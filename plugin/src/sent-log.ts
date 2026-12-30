import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readAuth } from "./auth.ts";
import { fwdHome, log } from "./state.ts";

// "Show what was sent" (spec §5.7): every body the plugin posts is kept in ~/.fwdbuilder/sent/, so anyone can check
// fwdbuilder.com/what-we-send against what their own Mac sent. The last 50 bodies, at most 20 MB, 0600 files in a 0700
// folder. Never the token: the saved one and any secret the caller names are replaced in every string and key, before
// a long string is cut, so no piece of one is kept either. Only bodies sent are kept, never replies.

const DEFAULTS = { keep: 50, maxBytes: 20 * 1024 * 1024 };
/** A string over this many characters (a logo's data URL) keeps only its first HEAD characters. */
const LONG = 2048;
const HEAD = 200;
let limits = { ...DEFAULTS };
let lastStamp = 0;
let lastMail = "";

/** Test seam: other limits (unset ones keep their default); null puts the defaults back. */
export function setSentLimits(next: Partial<typeof DEFAULTS> | null): void {
  limits = { ...DEFAULTS, ...(next ?? {}) };
}

/** ~/.fwdbuilder/sent, created 0700 (and tightened to 0700 if it was looser). */
export function sentDir(): string {
  const dir = path.join(fwdHome(), "sent");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}

/** A secret and what shows in its place. */
type Hidden = [value: string, label: string];
const hide = (s: string, secrets: Hidden[]) => secrets.reduce((t, [x, label]) => t.split(x).join(label), s);

/** A copy of `value` with every secret hidden and every long string cut to its head plus `[… N chars]`. */
function prepare(value: unknown, secrets: Hidden[]): unknown {
  if (typeof value === "string") {
    const s = hide(value, secrets);
    return s.length > LONG ? `${s.slice(0, HEAD)}[… ${s.length - HEAD} chars]` : s;
  }
  if (Array.isArray(value)) return value.map((v) => prepare(v, secrets));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [prepare(k, secrets) as string, prepare(v, secrets)]));
  }
  return value;
}

/** The kept bodies, oldest first. */
function keptFiles(dir: string): string[] {
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
}

/** Keeps the newest `keep` bodies, then removes the oldest until the folder is within `maxBytes`. */
function prune(dir: string): void {
  const files = keptFiles(dir);
  const drop = new Set(files.slice(0, Math.max(0, files.length - limits.keep)));
  let total = 0;
  for (const f of files.slice(drop.size).reverse()) {
    try {
      total += fs.statSync(path.join(dir, f)).size;
    } catch {
      continue;
    }
    if (total > limits.maxBytes) drop.add(f);
  }
  for (const f of drop) fs.rmSync(path.join(dir, f), { force: true });
  // Temp files a crash left behind, once they are an hour old.
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".tmp")) continue;
    try {
      if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 60 * 60_000) fs.rmSync(path.join(dir, f), { force: true });
    } catch {}
  }
}

/**
 * Keeps the body posted to `route` (as `{ route, at, body }`), with the saved token and `secrets` replaced. Never throws:
 * a post never fails because its copy couldn't be written.
 */
export function recordSent(route: string, body: unknown, secrets: (string | null | undefined)[] = []): void {
  // Asked every few seconds while a session waits: the same question again isn't kept, or nothing else would be.
  if (route === "/api/sessions/mail") {
    const said = JSON.stringify(body);
    if (said === lastMail) return;
    lastMail = said;
  }
  try {
    let saved: string | null = null;
    try {
      saved = readAuth()?.token ?? null;
    } catch {}
    // The saved token shows as "[token]", the caller's secrets as "[secret]". Empty ones would match everywhere.
    const all: Hidden[] = [
      ...(saved ? [[saved, "[token]"] as Hidden] : []),
      ...secrets.filter((s): s is string => typeof s === "string" && s.length > 0 && s !== saved).map((s): Hidden => [s, "[secret]"]),
    ];
    const dir = sentDir();
    let text = JSON.stringify({ route, at: new Date().toISOString(), body: prepare(body ?? {}, all) }, null, 2) + "\n";
    // Belt and braces: nothing in the final text may still hold a secret.
    text = hide(text, all);
    const slug = route.replace(/^\/api\//, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "post";
    // Names sort oldest first: the time in thousandths of a millisecond, going up within this process even in the same ms.
    lastStamp = Math.max(Date.now() * 1000, lastStamp + 1);
    const name = `${String(lastStamp).padStart(17, "0")}-${crypto.randomBytes(3).toString("hex")}-${slug}.json`;
    // Written to a temp file (not named .json, so never listed) and renamed into place: lastSent() never reads half an
    // entry. A failed write removes its temp file.
    const target = path.join(dir, name);
    const tmp = `${target}.tmp`;
    try {
      fs.writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, target);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
    prune(dir);
  } catch (e) {
    try {
      log(`sent log: ${e instanceof Error ? e.message : String(e)}`);
    } catch {}
  }
}

/** The most recent kept body (its file and text), or null when nothing was sent yet. */
export function lastSent(): { file: string; text: string } | null {
  const dir = sentDir();
  const last = keptFiles(dir).at(-1);
  if (!last) return null;
  const file = path.join(dir, last);
  return { file, text: fs.readFileSync(file, "utf8") };
}
