import { spawn } from "node:child_process";
import path from "node:path";
import { hookCanPost } from "../src/auth.ts";
import { log } from "../src/state.ts";

// SessionStart hook: starts the day's plan in the background (D-062) and returns at once. fwdbuilder says whether today's plan
// is still to be written, so only the first session of the day asks Haiku. Never writes to stdout, never blocks the session.
function main(): void {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  if (!hookCanPost()) return;
  try {
    spawn(process.execPath, [path.join(import.meta.dirname, "day-plan.ts")], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch (e) {
    log(`plan hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main();
process.exit(0);
