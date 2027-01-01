import "../src/cloud-proxy.ts";
import { spawn } from "node:child_process";
import path from "node:path";
import { hookCanPost, pauseLeft } from "../src/auth.ts";
import { isSessionId } from "../src/claude-code/paths.ts";
import { startMailbox } from "../src/mailbox.ts";
import { log } from "../src/state.ts";
import { readStdin } from "../src/stdin.ts";

// The session stopped, or was just opened: opens its mailbox and tells wait.sh where it is (D-111). Prints nothing when this computer isn't connected.
async function main(): Promise<void> {
  if (!hookCanPost() && pauseLeft() === null) return;
  const input = JSON.parse(await readStdin());
  if (!isSessionId(input?.session_id)) return;
  const open = startMailbox(input);
  if (!open) return;
  spawn(process.execPath, [path.join(import.meta.dirname, "mail.ts")], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  process.stdout.write(`${open.box}\n${open.mark}\n`);
}

main().catch((e) => log(`wait: ${e instanceof Error ? e.message : String(e)}`)).finally(() => process.stdout.write("", () => process.exit(0)));
