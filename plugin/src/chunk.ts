import type { Turn } from "./claude-code/sessions.ts";

export type Chunk = {
  cwd: string;
  branch: string | null;
  fromLine: number;
  toLine: number;
  endByte: number; // its last turn's endByte
  text: string;
  turns: Turn[];
};

const SEP = "\n\n";
const label = (t: Turn) => `[${t.role}] ${t.text}`;

function make(turns: Turn[], text: string): Chunk {
  const first = turns[0];
  const last = turns[turns.length - 1];
  return {
    cwd: first.cwd,
    branch: last.branch,
    fromLine: first.line,
    toLine: last.line,
    endByte: last.endByte,
    text,
    turns,
  };
}

/**
 * Group consecutive turns with the same key into chunks of at most maxChars (joined text).
 * keyOf maps a cwd to what must stay constant inside a chunk (default: the cwd; the pipeline passes the repo).
 */
export function chunkTurns(turns: Turn[], maxChars = 60_000, keyOf: (cwd: string) => string = (c) => c): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: Turn[] = [];
  let parts: string[] = [];
  let len = 0;
  const flush = () => {
    if (cur.length) chunks.push(make(cur, parts.join(SEP)));
    cur = [];
    parts = [];
    len = 0;
  };

  for (const turn of turns) {
    const piece = label(turn);
    if (cur.length && keyOf(cur[0].cwd) !== keyOf(turn.cwd)) flush();
    if (piece.length > maxChars) {
      flush();
      for (let i = 0; i < piece.length; i += maxChars) {
        const slice = piece.slice(i, i + maxChars);
        chunks.push(make([{ ...turn, text: slice }], slice));
      }
      continue;
    }
    const added = cur.length ? SEP.length + piece.length : piece.length;
    if (cur.length && len + added > maxChars) flush();
    len += cur.length ? SEP.length + piece.length : piece.length;
    cur.push(turn);
    parts.push(piece);
  }
  flush();
  return chunks;
}
