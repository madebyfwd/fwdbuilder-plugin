import "../src/cloud-proxy.ts";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { ApiError, ApiUnavailable, createApi, isSpaceFull } from "../src/api.ts";
import { agentNote, describeAgentAdd, describeAgentCheck, describeAgentDone, describeAgentDraft, describeAgentNext, draftImage, parseAgentAdd, parseAgentArgs, parseAgentCheck, parseAgentDraft } from "../src/agent.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import { readText } from "../src/stdin.ts";
import { isCloudSession } from "../src/auth.ts";
import { homeInstructions, noteAcrossRun } from "../src/state.ts";

// Claude runs this in a scheduled run of one of the person's agents (D-084): `next` for the job and one item, then `done`
// or `stuck`; an agent across apps (D-085) puts what it finds on roadmaps with `add`. Prints what to do; always exits 0. When fwdbuilder can't be reached it says to stop.
// A new agent first answers with `check` (D-086). One that makes content (D-097) sends each draft with `draft`.
const COMMAND = `node "${fileURLToPath(import.meta.url)}"`;

/** Whether its folder holds the person's instructions.md, when this machine can tell. */
const instructions = (): { instructions?: boolean } => {
  const has = isCloudSession() ? homeInstructions(process.cwd(), gitPlacement(process.cwd(), 3000).repoRoot) : undefined;
  return has === undefined ? {} : { instructions: has };
};

async function draft(ids: { agentId: string; externalId: string }, json: string): Promise<string> {
  const d = parseAgentDraft(json);
  if ("error" in d) return d.error;
  const { image: file, ...rest } = d;
  let image: { type: "image/png" | "image/jpeg"; data: string; alt: string } | null = null;
  if (file) {
    let bytes: Buffer;
    try { bytes = fs.readFileSync(file.path); } catch { return "Nothing was sent: the picture's file couldn't be read. Give its full path."; }
    const got = draftImage(bytes);
    if ("error" in got) return got.error;
    image = { ...got, alt: file.alt };
  }
  try {
    return describeAgentDraft(await createApi(undefined, { honorBackoff: false }).agentDraft({ agentId: ids.agentId, externalId: ids.externalId, ...rest, image }));
  } catch (e) {
    return `${e instanceof ApiUnavailable ? e.message : "fwdbuilder didn't answer."} Run the same command once more in a minute, with the same title: it is never added twice. If it fails again, finish with the stuck command.`;
  }
}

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
  } else if (args.do === "draft") {
    text = await draft(args, await readText());
  } else if (args.do === "check") {
    const answers = parseAgentCheck(await readText());
    if ("error" in answers) text = answers.error;
    else {
      try {
        text = describeAgentCheck(await createApi(undefined, { honorBackoff: false }).agentCheck({ agentId: args.agentId, externalId: args.externalId, ...answers, ...instructions() }));
      } catch (e) {
        text = `${e instanceof ApiUnavailable ? e.message : "fwdbuilder didn't answer."} Nothing was saved. Run the same command once more in a minute, then stop.`;
      }
    }
  } else {
    const { agentId, externalId } = args;
    try {
      const api = createApi(undefined, { honorBackoff: false });
      if (args.do === "next") {
        const r = await api.agentNext({ agentId, externalId, placement: gitPlacement(process.cwd(), 3000), canCheck: true, canDraft: true });
        if (r.go && "home" in r && isCloudSession()) noteAcrossRun(r.home);
        text = describeAgentNext(r, args, COMMAND);
      } else text = describeAgentDone(await api.agentDone({ agentId, externalId, prUrl: args.do === "done" ? args.prUrl : null, note: args.do === "stuck" ? agentNote(await readText()) : null, ...instructions() }));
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
