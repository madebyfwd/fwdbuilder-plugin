import "../src/cloud-proxy.ts";
import { fileURLToPath } from "node:url";
import { ApiError, ApiUnavailable, createApi, isSpaceFull } from "../src/api.ts";
import { agentNote, describeAgentAdd, describeAgentDone, describeAgentNext, parseAgentAdd, parseAgentArgs } from "../src/agent.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import { readText } from "../src/stdin.ts";
import { isCloudSession } from "../src/auth.ts";
import { noteAcrossRun } from "../src/state.ts";

// Claude runs this in a scheduled run of one of the person's agents (D-084): `next` for the job and one item, then `done`
// or `stuck`; an agent across apps (D-085) puts what it finds on roadmaps with `add`. Prints what to do; always exits 0. When fwdbuilder can't be reached it says to stop.
const COMMAND = `node "${fileURLToPath(import.meta.url)}"`;

async function main(): Promise<void> {
  const args = parseAgentArgs(process.argv.slice(2));
  let text: string;
  if ("error" in args) text = args.error;
  else if (args.do === "add") {
    const item = parseAgentAdd(await readText());
    if ("error" in item) text = item.error;
    else {
      try {
        text = describeAgentAdd(await createApi(undefined, { honorBackoff: false }).agentAdd({ agentId: args.agentId, externalId: args.externalId, ...item }));
      } catch (e) {
        text = isSpaceFull(e) ? "Nothing was added: this workspace is full. Finish now, and say so." : `${e instanceof ApiUnavailable ? e.message : "fwdbuilder didn't answer."} Nothing was added. Try once more in a minute.`;
      }
    }
  } else {
    const { agentId, externalId } = args;
    try {
      const api = createApi(undefined, { honorBackoff: false });
      if (args.do === "next") {
        const r = await api.agentNext({ agentId, externalId, placement: gitPlacement(process.cwd(), 3000) });
        if (r.go && "home" in r && isCloudSession()) noteAcrossRun();
        text = describeAgentNext(r, args, COMMAND);
      } else text = describeAgentDone(await api.agentDone({ agentId, externalId, prUrl: args.do === "done" ? args.prUrl : null, note: args.do === "stuck" ? agentNote(await readText()) : null }));
    } catch (e) {
      const why = e instanceof ApiUnavailable ? e.message
        : e instanceof ApiError && (e.status === 404 || e.status === 405) ? "This fwdbuilder doesn't have agents yet."
        : "fwdbuilder didn't answer.";
      text = args.do === "next" ? `${why} Run the same command once more in a minute; if it fails again, stop and change nothing.`
        : `${why} Nothing was saved. Run the same command once more in a minute, then stop.`;
    }
  }
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
