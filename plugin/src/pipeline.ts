import type { AgentAdapter, ClaudeRunner } from "./adapter.ts";
import { pluginVersion } from "./version.ts";
import { isSpaceFull, type FwdApi } from "./api.ts";
import { attachBrandFile, relativizeLogo, stripMachinePaths } from "./brand-files.ts";
import { chunkTurns } from "./chunk.ts";
import { gitPlacement } from "./claude-code/git.ts";
import type { SessionFile } from "./claude-code/sessions.ts";
import type { IngestPayload, Placement } from "./contract.ts";
import { MODEL, PROMPT_VERSION } from "./extract/prompt.ts";
import type { ExtractMode } from "./extract/prompt.ts";
import { getCheckpointRecord, log, rememberRepo, setCheckpoint, withLock } from "./state.ts";
import { stripHomePaths, stripHomePathsDeep } from "./paths.ts";
import { scrub } from "./scrub.ts";

export type PipelineDeps = {
  adapter: AgentAdapter;
  api: FwdApi;
  runner?: ClaudeRunner;
  status: "idle" | "ended";
  placementOf?: (cwd: string) => Placement;
  /** "knowledge" reads findings only, with its own checkpoints. Default "all". */
  mode?: ExtractMode;
  /** Shared by every transcript of one run (a worker, a backfill). Default: this process's. */
  run?: RunState;
};

/** A run stops extracting and posting once the space is full (the first cap 409), and logs that once. */
export type RunState = { spaceFull: boolean };
const processRun: RunState = { spaceFull: false };

export const KNOWLEDGE_PROMPT_VERSION = "knowledge-v2";
const KNOWLEDGE_NS = "knowledge";
const DESIGN_NS = "design";
/** A design pass is told apart on the server like a knowledge pass: it must not move a session's status or activity. */
export const DESIGN_PROMPT_VERSION = "knowledge-design-v1";
export type ProcessResult =
  | { chunks: number; created: { items: number; questions: number; decisions: number; findings: number }; merged: number; closed: number; answered: number; dropped: number; design: number; repoRoots: string[] }
  | "locked";

/** Extra passes when the transcript grew while we worked (a reply written during a run). */
const MAX_EXTRA_PASSES = 3;

export function processTranscript(file: SessionFile, deps: PipelineDeps): Promise<ProcessResult> {
  return withLock(file.externalId, async (touch) => {
    const result = { chunks: 0, created: { items: 0, questions: 0, decisions: 0, findings: 0 }, merged: 0, closed: 0, answered: 0, dropped: 0, design: 0, repoRoots: [] as string[] };
    try {
      // A Stop that fires while we hold the lock is skipped, so before releasing it, look again for new lines.
      for (let pass = 0; pass <= MAX_EXTRA_PASSES; pass++) {
        const grew = await runPass(file, deps, touch, result);
        if (!grew) break;
      }
      return result;
    } catch (e) {
      log(`processTranscript ${file.externalId} failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      throw e;
    }
  });
}

type Totals = Exclude<ProcessResult, "locked">;

/** Processes everything after the saved checkpoint. Returns false when there was nothing new to read. */
async function runPass(file: SessionFile, deps: PipelineDeps, touch: () => void, result: Totals): Promise<boolean> {
  const run = deps.run ?? processRun;
  // The space is full: leave the rest of the run's stretches (and their checkpoints) for a later run.
  if (run.spaceFull) return false;
  const mode = deps.mode ?? "all";
  const ns = mode === "knowledge" ? KNOWLEDGE_NS : mode === "design" ? DESIGN_NS : undefined;
  const saved = getCheckpointRecord(file.path, ns);
  const { turns, next, firstTimestamp } = deps.adapter.readTurns(file, { byte: saved.byte, line: saved.line });
  if (next.byte === saved.byte) return false;
  // The file's real first timestamp: stored on the first run, else read from the start of the file.
  const fromStart = () => (saved.byte === 0 ? firstTimestamp : deps.adapter.readTurns(file, { byte: 0, line: 0 }).firstTimestamp);
  const startedAt =
    saved.startedAt ?? fromStart() ?? turns.find((t) => t.timestamp)?.timestamp ?? new Date(file.mtimeMs).toISOString();
  const placementOf = deps.placementOf ?? gitPlacement;
  // A chunk never spans two repos, but moving between folders of one repo does not split it.
  const chunks = chunkTurns(turns, undefined, (cwd) => placementOf(cwd).repoRoot ?? cwd);
  for (const [i, chunk] of chunks.entries()) {
    const placement = placementOf(chunk.cwd);
    rememberRepo(placement);
    if (placement.repoRoot && !result.repoRoots.includes(placement.repoRoot)) result.repoRoots.push(placement.repoRoot);
    const context = await deps.api.context(placement);
    const { records, dropped, did } = await deps.adapter.extract(chunk, context, deps.runner, mode);
    const design = (records.design ?? []).flatMap((d) => {
      const rel = relativizeLogo(d, placement.repoRoot);
      return rel ? [stripMachinePaths(attachBrandFile(rel, placement.repoRoot), placement.repoRoot)] : [];
    });
    const payload: IngestPayload = {
      session: {
        externalId: file.externalId,
        agent: "claude-code",
        where: "local",
        branch: chunk.branch == null ? chunk.branch : stripHomePaths(scrub(chunk.branch)),
        worktreePath: null,
        pluginVersion: pluginVersion(),
        transcriptRef: file.path,
        ...(did ? { did: stripHomePaths(did) } : {}),
        startedAt,
        lastActivityAt:
          [...chunk.turns].reverse().find((t) => t.timestamp)?.timestamp ?? new Date(file.mtimeMs).toISOString(),
        status: deps.status,
      },
      placement,
      extraction: {
        fromLine: chunk.fromLine,
        toLine: chunk.toLine,
        model: MODEL,
        promptVersion: mode === "knowledge" ? KNOWLEDGE_PROMPT_VERSION : mode === "design" ? DESIGN_PROMPT_VERSION : PROMPT_VERSION,
        ranAt: new Date().toISOString(),
        dropped,
      },
      // Logo paths become repo-relative (outside the repo: dropped), then files inside the repo travel as data URLs (at most 1 MB each).
      records: stripHomePathsDeep({ ...records, design }),
    };
    let res;
    try {
      res = await deps.api.ingest(payload);
    } catch (e) {
      // The space is full (a 409 with the server's cap message; any other 409 is an error). This stretch is skipped
      // (sending it again would be refused, and re-run Haiku, each time), and the run stops: nothing more is extracted
      // or sent, and the stretches after this one keep their checkpoints for a later run. Logged once.
      if (!isSpaceFull(e)) throw e;
      run.spaceFull = true;
      log(`ingest for ${file.externalId} refused, the space reached its limit (${(e as Error).message}); stopping this run`);
      res = null;
    }
    // Pieces of one oversized turn share an endByte: only save once the turn's last piece is done.
    const midTurn = i + 1 < chunks.length && chunks[i + 1].endByte === chunk.endByte;
    if (!midTurn) setCheckpoint(file.path, { byte: chunk.endByte, line: chunk.toLine }, startedAt, ns);
    touch();
    if (!res) return false;
    result.chunks += 1;
    result.created.items += res.created.items;
    result.created.questions += res.created.questions;
    result.created.decisions += res.created.decisions;
    result.created.findings += res.created.findings;
    result.merged += res.merged;
    result.closed += res.closed;
    result.answered += res.answered;
    result.dropped += dropped;
    result.design += design.length;
  }
  setCheckpoint(file.path, next, startedAt, ns);
  return true;
}
