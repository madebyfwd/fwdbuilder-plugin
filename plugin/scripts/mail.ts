import "../src/cloud-proxy.ts";
import { spawn } from "node:child_process";
import { createApi } from "../src/api.ts";
import { hookCanPost } from "../src/auth.ts";
import { sweepMailboxes } from "../src/mailbox.ts";
import { runMail } from "../src/mail.ts";
import { log, withLock } from "../src/state.ts";

// Asks fwdbuilder for the messages typed on the Sessions page, for every session waiting on this computer (D-111). `--start` leaves it
// running by itself; a second one sees the lock and stops at once. It ends when no session waits.
async function main(): Promise<void> {
  if (process.argv[2] === "--start") {
    spawn(process.execPath, [import.meta.filename], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return;
  }
  if (!hookCanPost()) return;
  await withLock("mail", async (touch) => {
    sweepMailboxes();
    await runMail(createApi(), touch);
  });
}

main().catch((e) => log(`mail failed: ${e instanceof Error ? e.message : String(e)}`)).finally(() => process.exit(0));
