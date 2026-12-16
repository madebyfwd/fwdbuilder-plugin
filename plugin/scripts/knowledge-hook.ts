import "../src/cloud-proxy.ts";
import { fileURLToPath } from "node:url";
import { createApi } from "../src/api.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import type { KnowledgeToc } from "../src/contract.ts";
import { formatAddLine, formatToc, isEmptyToc } from "../src/knowledge.ts";
import { log } from "../src/state.ts";
import { readStdin } from "../src/stdin.ts";
import { hookCanPost } from "../src/auth.ts";

// SessionStart hook: tells the new session what fwdbuilder knows about its app (names only).
// The only hook that writes to stdout: the table of contents and the add-item line, as JSON. Any failure prints nothing.
const COMMAND = `node "${fileURLToPath(new URL("./knowledge.ts", import.meta.url))}"`;
const ADD_COMMAND = `node "${fileURLToPath(new URL("./add-item.ts", import.meta.url))}"`;

const isToc = (t: unknown): t is NonNullable<KnowledgeToc> =>
  !!t && typeof t === "object" && typeof (t as { appName?: unknown }).appName === "string"
  && Array.isArray((t as { topics?: unknown }).topics);

async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  // Not connected, a refused token, or the back-off after a failed post: nothing to do (spec §5.5).
  if (!hookCanPost()) return;
  try {
    let cwd = process.cwd();
    try {
      const input = JSON.parse(await readStdin()) as { cwd?: unknown };
      if (typeof input.cwd === "string" && input.cwd) cwd = input.cwd;
    } catch {
      // no usable hook input: the hook runs in the session folder anyway
    }
    const toc = await createApi().knowledgeToc(gitPlacement(cwd, 1000), 1500);
    if (!isToc(toc)) return; // Unsorted: no app to add to
    const add = formatAddLine(ADD_COMMAND);
    const context = isEmptyToc(toc) ? add : `${formatToc(toc, COMMAND)}\n${add}`;
    const out = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } };
    process.stdout.write(JSON.stringify(out));
  } catch (e) {
    log(`knowledge hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// Exit only once stdout is flushed (a pipe write can be asynchronous).
main().finally(() => process.stdout.write("", () => process.exit(0)));
