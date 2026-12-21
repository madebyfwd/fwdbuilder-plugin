import "../src/cloud-proxy.ts";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkApiUrl, DEFAULT_API_URL, isLoopbackHost, LOCAL_API_URL, saveAuth, sweepStaleTemps } from "../src/auth.ts";
import type { SentBodies } from "../src/contract.ts";
import { checkPrivateFolder, type FolderCheck } from "../src/private-folder.ts";
import { recordSent } from "../src/sent-log.ts";
import { fwdHome } from "../src/state.ts";

// /fwdbuilder:connect (spec §5.5), like signing in on a TV: ask fwdbuilder for a short code, open its approval page in
// the browser, check every 3 s for up to 9.5 minutes, then save the token in ~/.fwdbuilder/auth.json (0600).
//   node scripts/connect.ts                  connect to fwdbuilder.com
//   node scripts/connect.ts --url <address>  connect to another fwdbuilder (it must pass the host rules)
//   node scripts/connect.ts --local          post to the fwdbuilder running on this computer (http://localhost:3100), no token

/** Every 3 s is 20 polls a minute, well under the server's 60 a minute per address (friends may share one). */
const POLL_MS = 3_000;
/** 9.5 minutes, so the wait (with its last poll's 10 s timeout) ends inside the command's 10-minute Bash timeout. */
const WAIT_MS = 9.5 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;
/** The longest Retry-After honoured; more than this waits this long. */
const RETRY_AFTER_MAX_MS = 60_000;
const MAC_NAME_MAX = 60;
/** A token is 43 base64url characters; accept a little room, nothing else. */
const TOKEN = /^[A-Za-z0-9_-]{20,200}$/;

export type ConnectOptions = {
  url?: string;
  local?: boolean;
  /** Opens the approval page; the real one uses the system's browser command (browserCommand). */
  openUrl?: (url: string) => void;
  /** Checks the token's folder is private (Windows only does anything); tests pass their own. */
  checkFolder?: (dir: string) => FolderCheck;
  print?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** The arguments to repeat in the "run it yourself" line when the folder can't be written. */
  args?: string[];
};
export type ConnectResult = { ok: true; spaceName: string } | { ok: false; error: string };

/** The Mac's own name (`scutil --get ComputerName`); on Windows, COMPUTERNAME; on Linux, none beyond the host name. */
function systemComputerName(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return execFileSync("scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 2_000 });
  if (platform === "win32") return process.env.COMPUTERNAME ?? "";
  return "";
}

/** The computer's name for the approval page: its own name, else the host name; printable, at most 60 characters. */
export function macName(computerName: () => string = systemComputerName, platform: NodeJS.Platform = process.platform): string {
  const clean = (s: string) => s.replace(/[\p{C}]/gu, "").replace(/\s+/g, " ").trim().slice(0, MAC_NAME_MAX).trim();
  let name = "";
  try {
    name = clean(computerName());
  } catch {}
  if (!name) name = clean(os.hostname());
  return name || (platform === "darwin" ? "Mac" : "Computer");
}

export function parseConnectArgs(args: string[]): { ok: true; url: string | undefined; local: boolean } | { ok: false; error: string } {
  let url: string | undefined;
  let local = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--local") local = true;
    else if (a === "--url") {
      url = args[++i];
      if (!url || url.startsWith("--")) return { ok: false, error: "--url needs an address, e.g. --url https://app.fwdbuilder.com" };
    } else return { ok: false, error: `Unknown option ${a}. Use --url <address> or --local.` };
  }
  return { ok: true, url, local };
}

/**
 * The command that opens a URL in the default browser, with the URL as its own argument (no shell reads it, so an
 * "&" in it stays part of the URL). Windows: rundll32's URL handler, as `start` would need cmd.exe and its quoting.
 */
export function browserCommand(url: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["rundll32.exe", ["url.dll,FileProtocolHandler", url]];
  return ["xdg-open", [url]];
}

/** Opens a URL in the default browser; when that fails, the printed link is enough. */
function openInBrowser(url: string): void {
  const [cmd, args] = browserCommand(url);
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}

/** A write refused by the system (a sandbox, or the folder's permissions), not a missing file or a full disk. */
export const isWriteBlocked = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "EPERM" || code === "EACCES";
};

/** Quotes one word for the shell, only when it needs it. */
const shellWord = (w: string) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`);

/**
 * What to print when ~/.fwdbuilder can't be written: Claude Code's sandbox blocks it, so the person runs the same
 * command themselves with "!", which runs it outside the sandbox and shows its output in the conversation.
 */
export function blockedMessage(dir: string, args: string[] = [], script: string = fileURLToPath(import.meta.url)): string {
  const cmd = ["node", script, ...args].map(shellWord).join(" ");
  return [
    `Can't save the connection: this computer refused a write to ${dir}. Claude Code's sandbox usually does this.`,
    `Run it yourself by typing this in Claude Code (the "!" runs it outside the sandbox):`,
    `! ${cmd}`,
  ].join("\n");
}

/** Creates the folder if needed and writes then removes a probe file, so a blocked folder shows before any code is asked for. */
function probeHome(): void {
  const dir = fwdHome();
  const probe = path.join(dir, `.probe.${process.pid}.tmp`);
  fs.writeFileSync(probe, "", { mode: 0o600 });
  fs.rmSync(probe, { force: true });
}

type ConnectRoute = "/api/plugin/connect/start" | "/api/plugin/connect/poll";

/** Posts a connect body (kept in the sent log with the poll secret hidden; the reply, with its token, never is). */
async function postJson<R extends ConnectRoute>(base: string, route: R, body: SentBodies[R]): Promise<{ status: number; json: any; retryAfterMs: number | null }> {
  recordSent(route, body, ["pollSecret" in body ? body.pollSecret : null]);
  const res = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "error",
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  const seconds = Number(res.headers.get("retry-after"));
  return { status: res.status, json, retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null };
}

export async function connect(name: string, opts: ConnectOptions = {}): Promise<ConnectResult> {
  const print = opts.print ?? ((l: string) => console.log(l));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const openUrl = opts.openUrl ?? openInBrowser;
  const fail = (error: string): ConnectResult => {
    print(error);
    return { ok: false, error };
  };
  // A sandbox that blocks ~/.fwdbuilder would only fail at the end, after the person approved: check first.
  const homeDir = process.env.FWDBUILDER_HOME ?? path.join(os.homedir(), ".fwdbuilder");
  try {
    probeHome();
  } catch (e) {
    if (isWriteBlocked(e)) return fail(blockedMessage(homeDir, opts.args));
    throw e;
  }
  sweepStaleTemps();
  // Windows: the token's folder must still be private to this person before anything is asked of the server.
  const folder = (opts.checkFolder ?? checkPrivateFolder)(fwdHome());
  if (!folder.ok) return fail(folder.error);
  if (folder.note) print(folder.note);

  if (opts.local) {
    const url = opts.url ?? LOCAL_API_URL;
    const checked = checkApiUrl(url);
    if (!checked.ok || !isLoopbackHost(new URL(checked.base).hostname)) {
      return fail(`--local is for a fwdbuilder running on this computer (like ${LOCAL_API_URL}), not ${url}.`);
    }
    saveAuth({ apiUrl: checked.base, token: null, local: true });
    print(`This computer now posts to the fwdbuilder running here, at ${checked.base}.`);
    return { ok: true, spaceName: "this computer's fwdbuilder" };
  }

  const checked = checkApiUrl(opts.url ?? DEFAULT_API_URL);
  if (!checked.ok) return fail(`Can't connect: ${checked.detail}.`);
  const base = checked.base;
  const env = process.env.FWDBUILDER_API_URL;
  if (env && checkApiUrl(env).ok && (checkApiUrl(env) as { base: string }).base !== base) {
    print(`Note: FWDBUILDER_API_URL is set to ${env}, so the plugin posts there, not to ${base}, until you unset it.`);
  }

  let started: Awaited<ReturnType<typeof postJson>>;
  try {
    started = await postJson(base, "/api/plugin/connect/start", { macName: name });
  } catch (e) {
    return fail(`Couldn't reach ${base} (${e instanceof Error ? e.message : String(e)}). Check your connection and run /fwdbuilder:connect again.`);
  }
  const { code, pollSecret } = started.json ?? {};
  if (started.status !== 200 || typeof code !== "string" || typeof pollSecret !== "string") {
    const why = typeof started.json?.error === "string" ? started.json.error : `status ${started.status}`;
    return fail(`${base} didn't start connecting (${why}). Run /fwdbuilder:connect again in a moment.`);
  }
  // The server may name its approval page; only one on the same site is followed.
  let approveUrl = `${base}/connect?code=${encodeURIComponent(code)}`;
  const offered = started.json.approveUrl;
  if (typeof offered === "string") {
    try {
      if (new URL(offered).origin === base) approveUrl = offered;
    } catch {}
  }

  print(`Your code: ${code}`);
  print(`Approve "${name}" in your browser: ${approveUrl}`);
  print("If the page didn't open, copy the link into your browser. Waiting for approval (about 9 minutes)...");
  try {
    openUrl(approveUrl);
  } catch {}

  const deadline = now() + WAIT_MS;
  let wait = POLL_MS;
  let seenWaiting = false;
  while (now() < deadline) {
    await sleep(Math.min(wait, deadline - now()));
    wait = POLL_MS;
    let reply: Awaited<ReturnType<typeof postJson>>;
    try {
      reply = await postJson(base, "/api/plugin/connect/poll", { code, pollSecret });
    } catch {
      continue; // a dropped connection, a slow answer: try again on the next tick
    }
    // Busy (429: wait as long as it says) or down (5xx): try again. Any other refusal won't change by asking again.
    if (reply.status === 429) {
      wait = Math.min(Math.max(reply.retryAfterMs ?? POLL_MS, POLL_MS), RETRY_AFTER_MAX_MS);
      continue;
    }
    if (reply.status >= 500) continue;
    if (reply.status !== 200) {
      const why = typeof reply.json?.error === "string" ? `: ${reply.json.error}` : "";
      return fail(`${base} refused the check (status ${reply.status}${why}). Run /fwdbuilder:connect again.`);
    }
    const status = reply.json?.status;
    if (status === "waiting" || status === "pending") {
      seenWaiting = true;
      continue;
    }
    if (status === "approved" && typeof reply.json.token === "string" && TOKEN.test(reply.json.token)) {
      const spaceName = typeof reply.json.spaceName === "string" && reply.json.spaceName.trim() ? reply.json.spaceName.trim() : "your fwdbuilder space";
      saveAuth({ apiUrl: base, token: reply.json.token, spaceName });
      print(`Connected to ${spaceName}.`);
      return { ok: true, spaceName };
    }
    if (status === "approved") return fail(`${base} sent a token this plugin can't use. Run /fwdbuilder:connect again.`);
    // Only "expired" (or "cancelled") ends the wait: a reply without a status, or one this plugin doesn't know, asks again.
    if (status !== "expired" && status !== "cancelled") continue;
    // Over after waiting: the approval's one reply (with the token) may have been lost on the way here.
    if (seenWaiting) {
      return fail(
        `This code was approved but the reply was lost, or it expired. If a computer named ${name} now shows in Settings › Connected Macs, disconnect it and run connect again.`,
      );
    }
    return fail("That code expired or was cancelled. Run /fwdbuilder:connect again.");
  }
  return fail("No approval after 9 minutes, so this attempt stopped. Run /fwdbuilder:connect again.");
}

async function main(): Promise<number> {
  const parsed = parseConnectArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    return 2;
  }
  const args = process.argv.slice(2);
  try {
    const r = await connect(macName(), { url: parsed.url, local: parsed.local, args });
    return r.ok ? 0 : 1;
  } catch (e) {
    // Blocked later on (saving the token, say): same way out as the check before connecting.
    if (!isWriteBlocked(e)) throw e;
    console.log(blockedMessage(process.env.FWDBUILDER_HOME ?? path.join(os.homedir(), ".fwdbuilder"), args));
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
