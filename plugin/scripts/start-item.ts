import "../src/cloud-proxy.ts";
import { fileURLToPath } from "node:url";
import { ApiError, ApiUnavailable, createApi } from "../src/api.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import { describeStart, parseStartArgs, startNoAnswer, startUnknown } from "../src/start-item.ts";
import { readLastStatus, writeLastStatus } from "../src/state.ts";
import { readText } from "../src/stdin.ts";

// Claude runs this in the session folder just before its first change for a task (D-099), with the task as JSON on stdin
// through a quoted heredoc. Prints one line; always exits 0.
const command = (name: string) => `node "${fileURLToPath(new URL(`./${name}.ts`, import.meta.url))}"`;

async function main(): Promise<void> {
  const args = parseStartArgs(process.argv.slice(2), await readText());
  let text: string;
  if ("error" in args) text = args.error;
  else {
    try {
      const r = await createApi(undefined, { honorBackoff: false }).startItem({ placement: gitPlacement(process.cwd(), 3000), ...args });
      const last = r.started ? readLastStatus(args.externalId) : null;
      if (last) writeLastStatus(args.externalId, { ...last, holding: true, reminded: undefined, heard: undefined, item: undefined, untold: undefined });
      text = describeStart(r, { start: command("start-item"), claim: command("claim"), progress: command("progress") }, args.externalId);
    } catch (e) {
      text = e instanceof ApiUnavailable ? `Nothing was started on the roadmap. ${e.message} Go on with the work.`
        : e instanceof ApiError && (e.status === 404 || e.status === 405) ? startUnknown : startNoAnswer;
    }
  }
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
