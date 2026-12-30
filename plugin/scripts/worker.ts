import "../src/cloud-proxy.ts";
import fs from "node:fs";
import { claudeCodeAdapter } from "../src/claude-code/adapter.ts";
import type { SessionFile } from "../src/claude-code/sessions.ts";
import { isSessionId, isTranscriptPath } from "../src/claude-code/paths.ts";
import { createApi } from "../src/api.ts";
import { hookCanPost } from "../src/auth.ts";
import { runKnowledgeWork } from "../src/competitors.ts";
import { processTranscript } from "../src/pipeline.ts";
import { log } from "../src/state.ts";
import { syncRepo } from "../src/sync.ts";
import { writeUpdates } from "../src/update.ts";
import { runRoadmapCheck } from "../src/roadmap-check.ts";
import { runDayPlan } from "../src/day-plan.ts";
import { runQuestionCheck } from "../src/question-check.ts";
import { runTopicCheck } from "../src/topic-check.ts";
import { runMessageCheck } from "../src/message-check.ts";
import { runIdeaCheck } from "../src/idea-check.ts";
import { runTaskClean } from "../src/task-clean.ts";
import { runStepCheck } from "../src/step-check.ts";
import { sendGithubHint } from "../src/github-hint.ts";

// Background worker started by the Stop hook: extract new turns of one transcript. Always exits 0.
async function main(): Promise<void> {
  const [transcript, sessionId] = process.argv.slice(2);
  try {
    if (!isSessionId(sessionId) || !transcript || !isTranscriptPath(transcript)) {
      throw new Error("usage: worker.ts <transcript_path> <session_id> (a Claude transcript and a plain session id)");
    }
    const st = fs.statSync(transcript);
    const file: SessionFile = { externalId: sessionId, path: transcript, mtimeMs: st.mtimeMs, sizeBytes: st.size };
    const api = createApi();
    const r = await processTranscript(file, { adapter: claudeCodeAdapter, api, status: "idle" });
    // A post failed meanwhile (the back-off) or the token was refused: leave the rest for the next Stop.
    if (!hookCanPost()) return;
    await sendGithubHint(api);
    // What the person told their product agent on Today: they wait for it.
    await runMessageCheck(api);
    if (!hookCanPost()) return;
    // This session's manual tasks: which ones the conversation shows are done. First, so the list is right soon after the reply.
    await runStepCheck(api, sessionId, transcript);
    if (!hookCanPost()) return;
    // Ideas the person threw in, soon after they did.
    await runIdeaCheck(api);
    if (!hookCanPost()) return;
    if (r !== "locked") {
      for (const repoRoot of r.repoRoots) {
        try {
          await syncRepo(repoRoot, { api });
        } catch (e) {
          log(`worker sync ${repoRoot} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      // Haiku writes each touched app's Update once per app (the server says when one is due).
      if (!hookCanPost()) return;
      await writeUpdates(r.repoRoots, api);
      // Haiku checks the roadmaps against the focus (the server says when a check is due).
      if (!hookCanPost()) return;
      await runRoadmapCheck(api);
      // Today's plan, when the session start didn't write it (a plugin updated mid-day, or its job failed). Once a day.
      if (!hookCanPost()) return;
      await runDayPlan(api);
      // Open questions a later decision or question settled (the server says when a check is due).
      if (!hookCanPost()) return;
      await runQuestionCheck(api);
      // Roadmap cards with no topic yet, such as the ones this session just added.
      if (!hookCanPost()) return;
      await runTopicCheck(api);
    }
    if (!hookCanPost()) return;
    // Every open manual task, also of closed sessions: which ones are done elsewhere or no longer matter (the server says when, once a day).
    await runTaskClean(api);
    if (!hookCanPost()) return;
    // Competitor profiles and the weekly refresh, last so they never hold up the work above. At most once per 10 minutes; never throws.
    await runKnowledgeWork(api);
  } catch (e) {
    // The pipeline logs its own failures; this covers the rest (bad args, missing file).
    log(`worker ${sessionId ?? "?"} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
