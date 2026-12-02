// What a prompt is about, in one line (the session's workingOn). Shared with the server, which cleans labels it receives
// and labels stored by older plugins the same way, so the two can't drift apart.

const MARKER = /^fwdbuilder item: [0-9a-f-]{36}\s*$/;
/** An opening or closing tag such as `<pasted_content id="ec32">` or `</command-name>`; not a lone "<". */
const TAG = /<\/?[A-Za-z][\w-]*(\s[^<>]*)?>/g;
/** Blocks Claude Code adds that are not the person's words. */
const NOT_THEIRS = /<(system-reminder|local-command-stdout|local-command-stderr|command-message)\b[^>]*>[\s\S]*?<\/\1\b[^>]*>/g;
/** Text the person pasted, closed or not (the opening tag alone ends at the end of the prompt). */
const PASTED = /<pasted_content\b[^>]*>([\s\S]*?)(<\/pasted_content\b[^>]*>|$)/g;

const firstOf = (text: string): string | null =>
  text.split("\n").map((l) => l.replace(TAG, "").trim()).find((l) => l && !MARKER.test(l)) ?? null;

/**
 * The first meaningful line of a prompt: the person's own words first, outside anything pasted; else the first line of
 * what they pasted; never a tag. Null when nothing is left.
 */
export function firstLine(prompt: string): string | null {
  const text = prompt.replace(/\r\n?/g, "\n").replace(NOT_THEIRS, "\n");
  const pasted: string[] = [];
  const own = text.replace(PASTED, (_, body: string) => { pasted.push(body); return "\n"; });
  return firstOf(own) ?? firstOf(pasted.join("\n"));
}

/** A stored label without tags (older plugins could send `<pasted_content id="…">` as is); null when nothing is left. */
export function cleanLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  return label.replace(TAG, "").replace(/\s+/g, " ").trim() || null;
}
