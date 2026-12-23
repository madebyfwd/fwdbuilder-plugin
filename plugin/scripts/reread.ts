import "../src/cloud-proxy.ts";
import { reread } from "../src/reread.ts";
import { log } from "../src/state.ts";

// Started by the hooks, detached: reads a session's last reply again and says what it asks (D-093).
async function main(): Promise<void> {
  try {
    await reread(JSON.parse(process.argv[2] ?? "null") ?? {});
  } catch (e) {
    log(`reread: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
