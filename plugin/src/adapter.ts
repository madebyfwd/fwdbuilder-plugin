import type { Chunk } from "./chunk.ts";
import type { Checkpoint, SessionFile, readTurns } from "./claude-code/sessions.ts";
import type { ExtractMode } from "./extract/prompt.ts";
import type { ContextResponse, ExtractedRecords } from "./contract.ts";

/** tools: built-in tools the call may use (none by default); timeoutMs: how long before the call is killed; repo: a folder whose own instructions Claude follows (D-112). */
export type RunOptions = { tools?: string[]; timeoutMs?: number; repo?: string };
export type ClaudeRunner = (prompt: string, schema: object, opts?: RunOptions) => Promise<unknown>;
export type ExtractResult = { records: ExtractedRecords; dropped: number;
  /** What the stretch did, in a line or two (D-113). Only a full pass says it. */
  did?: string | null };

export interface AgentAdapter {
  id: "claude-code";
  readSessions(opts?: { projectsDir?: string }): SessionFile[];
  readTurns(file: SessionFile, from: Checkpoint): ReturnType<typeof readTurns>;
  extract(chunk: Chunk, context: ContextResponse, runner?: ClaudeRunner, mode?: ExtractMode): Promise<ExtractResult>;
  launch(itemId: string): Promise<never>;
}
