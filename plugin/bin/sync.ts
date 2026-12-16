import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApi } from "../src/api.ts";
import { isCloudSession, resolveApi } from "../src/auth.ts";
import { knownRepos, log } from "../src/state.ts";
import { discoverRepos } from "../src/discover.ts";
import { syncRepo } from "../src/sync.ts";

const REASONS = {
  "not-linked": "not linked to an app",
  "no-commits": "no commits yet",
  "no-shipping-branch": "no main or master branch — set the shipping branch in Settings",
  "scan-failed": "couldn't read git history",
} as const;

// Refreshes Shipped for every repo the plugin has seen. Always exits 0.
async function main(): Promise<void> {
  if (isCloudSession()) {
    console.log("Shipped is read from git on your own computer, not in a cloud session. Run this there.");
    return;
  }
  const target = resolveApi();
  if (!target.ok) {
    console.log(target.reason === "not-connected" ? "This computer isn't connected to fwdbuilder. Run /fwdbuilder:connect first." : `Not posting: ${target.detail}.`);
    return;
  }
  const api = createApi(undefined, { honorBackoff: false });
  try {
    discoverRepos();
  } catch (e) {
    log(`discoverRepos failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  // transcripts from before the hooks existed still name their repos
  const repos = knownRepos();
  if (repos.length === 0) console.log("No repos known yet. Work in a repo with Claude Code first.");
  for (const { repoRoot } of repos) {
    const name = path.basename(repoRoot);
    try {
      const r = await syncRepo(repoRoot, { api, force: true });
      if (r === "locked") console.log(`${name}: busy, try again in a moment`);
      else if (r === "skipped") console.log(`${name}: skipped`);
      else if (!r.stored) console.log(`${name}: ${REASONS[r.reason ?? "not-linked"]}`);
      else console.log(`${name}: ${r.days} ${r.days === 1 ? "day" : "days"}, ${r.closed} ${r.closed === 1 ? "item" : "items"} closed`);
    } catch (e) {
      log(`sync ${repoRoot} failed: ${e instanceof Error ? e.message : String(e)}`);
      console.log(`${name}: FAILED (see ~/.fwdbuilder/log.txt)`);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().finally(() => process.exit(0));
}
