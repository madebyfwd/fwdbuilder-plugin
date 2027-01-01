import "../src/cloud-proxy.ts";
import { fileURLToPath } from "node:url";
import { createApi } from "../src/api.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import type { KnowledgeToc } from "../src/contract.ts";
import { formatAddLine, formatDecideLine, formatGoalLine, formatNextLine, formatToc, isEmptyToc } from "../src/knowledge.ts";
import { formatStartLine } from "../src/start-item.ts";
import { isSessionId } from "../src/claude-code/paths.ts";
import { log } from "../src/state.ts";
import { readStdin } from "../src/stdin.ts";
import { hookCanPost } from "../src/auth.ts";

// SessionStart hook: tells the new session what fwdbuilder knows about its app (names only).
// Writes to stdout the table of contents, the add-item, next-item and start-item lines, and when to decide without asking, as JSON. Any failure prints nothing.
const COMMAND = `node "${fileURLToPath(new URL("./knowledge.ts", import.meta.url))}"`;
const ADD_COMMAND = `node "${fileURLToPath(new URL("./add-item.ts", import.meta.url))}"`;
const CLAIM_COMMAND = `node "${fileURLToPath(new URL("./claim.ts", import.meta.url))}"`;

const START_COMMAND = `node "${fileURLToPath(new URL("./start-item.ts", import.meta.url))}"`;

const isToc = (t: unknown): t is NonNullable<KnowledgeToc> =>
  !!t && typeof t === "object" && typeof (t as { appName?: unknown }).appName === "string"
  && Array.isArray((t as { topics?: unknown }).topics);

async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  // Not connected, a refused token, or the back-off after a failed post: nothing to do (spec §5.5).
  if (!hookCanPost()) return;
  try {
    let cwd = process.cwd();
    let sessionId: string | null = null;
    try {
      const input = JSON.parse(await readStdin()) as { cwd?: unknown; session_id?: unknown };
      if (typeof input.cwd === "string" && input.cwd) cwd = input.cwd;
      if (isSessionId(input.session_id)) sessionId = input.session_id;
    } catch {
      // no usable hook input: the hook runs in the session folder anyway
    }
    const toc = await createApi().knowledgeToc(gitPlacement(cwd, 1000), 1500);
    if (!isToc(toc)) return; // Unsorted: no app to add to
    const add = [formatAddLine(ADD_COMMAND), ...(sessionId ? [formatNextLine(CLAIM_COMMAND, sessionId), formatStartLine(START_COMMAND, sessionId)] : []), formatDecideLine(), ...(formatGoalLine(toc.goal) ? [formatGoalLine(toc.goal)] : [])].join("\n");
    const context = isEmptyToc(toc) ? add : `${formatToc(toc, COMMAND)}\n${add}`;
    const out = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } };
    process.stdout.write(JSON.stringify(out));
  } catch (e) {
    log(`knowledge hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// Exit only once stdout is flushed (a pipe write can be asynchronous).
main().finally(() => process.stdout.write("", () => process.exit(0)));
