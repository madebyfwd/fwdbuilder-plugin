import { TAIL_BYTES, tail } from "./remote.ts";

/** Claude Code writes `{"type":"custom-title","customTitle":"…","sessionId":"…"}` when a session is named, and repeats it. */
const TITLE_LINE = /^\{"type":"custom-title".*$/gm;

/**
 * The name the person gave the session in Claude Code, raw (the caller scrubs and caps it); null when it has none or the
 * name is not in the transcript's tail. Undocumented by Claude Code, so anything unexpected gives null.
 * The automatic title (`ai-title`) is not used: it is a guess and goes stale.
 */
export function sessionName(transcriptPath: string): string | null {
  try {
    for (const line of [...tail(transcriptPath, TAIL_BYTES).matchAll(TITLE_LINE)].reverse()) {
      try {
        const t = (JSON.parse(line[0]) as { customTitle?: unknown }).customTitle;
        if (typeof t !== "string") continue;
        const name = t.replace(/\s+/g, " ").trim();
        return name || null;
      } catch {
        // a line cut at the start of the tail: try an older one
      }
    }
    return null;
  } catch {
    return null;
  }
}
