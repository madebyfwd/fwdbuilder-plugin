import "../src/cloud-proxy.ts";
import { spawn } from "node:child_process";
import path from "node:path";
import { readStdin } from "../src/stdin.ts";

// A session's end. Claude Code cuts every SessionEnd hook off after 1.5 seconds, and closing many sessions at once took ours longer:
// each showed "Hook cancelled". So this only hands the end to a detached process (signal-retry.ts) and is done. It loads next to
// nothing on purpose: keep it that way. A cloud session's computer goes away with it, so there the end is still sent at once.
async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  if (process.env.CLAUDE_CODE_REMOTE === "true") {
    await import("./signal-hook.ts"); // reads stdin and exits by itself
    return new Promise(() => {});
  }
  const at = new Date().toISOString();
  const i = JSON.parse(await readStdin());
  const input = Object.fromEntries(["hook_event_name", "session_id", "transcript_path", "cwd"].map((k) => [k, i?.[k]]));
  const child = spawn(process.execPath, [path.join(import.meta.dirname, "signal-retry.ts")], { detached: true, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  child.unref();
  await new Promise<void>((done) => {
    child.on("error", () => done());
    child.stdin.on("error", () => done());
    child.stdin.end(JSON.stringify({ at, input }), () => done());
  });
}

main().catch(() => {}).finally(() => process.exit(0));
