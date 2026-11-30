import type { AgentAdapter } from "../adapter.ts";
import { extractChunk } from "../extract/extract.ts";
import { listSessionFiles, readTurns } from "./sessions.ts";

export const claudeCodeAdapter: AgentAdapter = {
  id: "claude-code",
  readSessions: (opts) => listSessionFiles(opts?.projectsDir),
  readTurns: (file, from) => readTurns(file.path, from),
  extract: (chunk, context, runner, mode) => extractChunk(chunk, context, runner, mode),
  launch: () => Promise.reject(new Error("launch is not part of slice 1")),
};
