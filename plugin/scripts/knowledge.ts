import "../src/cloud-proxy.ts";
import { ApiUnavailable, createApi } from "../src/api.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import { runKnowledgeWork, type KnowledgeRun } from "../src/competitors.ts";
import { parseDetailsArgs } from "../src/knowledge.ts";

// Details on request: Claude runs this in the session folder, e.g. `node ".../knowledge.ts" competitor pricing`.
// Prints the app's knowledge as markdown. Always exits 0.
// `knowledge.ts refresh` runs the worker's competitor work now (a requested description draft, find or positioning, profile
// drafts and one due app's refresh) and says what each job did.

function describe(r: KnowledgeRun): string {
  if (!r.ran) return `No competitor work sent: ${r.note}. Details are in ~/.fwdbuilder/log.txt.`;
  const lines = r.jobs.map((j) => `- ${j}.`);
  lines.push(`${r.changes} ${r.changes === 1 ? "change" : "changes"} waiting for review.`);
  return lines.join("\n");
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let text: string;
  if (argv.length === 1 && argv[0]!.trim().toLowerCase() === "refresh") {
    text = describe(await runKnowledgeWork(createApi(undefined, { honorBackoff: false }), { force: true }));
  } else {
    const { kind, topic } = parseDetailsArgs(argv);
    try {
      const d = await createApi(undefined, { honorBackoff: false }).knowledgeDetails(gitPlacement(process.cwd(), 3000), kind, topic, 5_000);
      text = d ? d.markdown : "This folder isn't part of an app in fwdbuilder yet, so there's no app knowledge to read.";
    } catch (e) {
      text = e instanceof ApiUnavailable ? e.message : "fwdbuilder didn't answer, so the app's knowledge can't be read right now.";
    }
  }
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
