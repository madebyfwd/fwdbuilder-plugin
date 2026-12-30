import "../src/cloud-proxy.ts";
import { createApi } from "../src/api.ts";
import { hookCanPost } from "../src/auth.ts";
import { runMessageCheck } from "../src/message-check.ts";
import { log } from "../src/state.ts";

// Answers what the person told their product agent on Today (D-107). The worker does the same after a reply; a helper such as
// agentclone runs this every minute, so an answer doesn't wait for a session. Quiet when nothing waits; always exits 0.
async function main(): Promise<void> {
  if (!hookCanPost()) return;
  const n = await runMessageCheck(createApi());
  if (n) process.stdout.write(`Answered ${n} message${n === 1 ? "" : "s"}.\n`);
}

main().catch((e) => log(`messages failed: ${e instanceof Error ? e.message : String(e)}`)).finally(() => process.exit(0));
