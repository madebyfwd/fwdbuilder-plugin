import type { KnowledgeKind, KnowledgeToc } from "./contract.ts";
import { stripHomePaths } from "./paths.ts";
import { scrub } from "./scrub.ts";

export const TOC_MAX_CHARS = 600;
const TOPIC_MAX_CHARS = 40;
/** The longest topic the details route accepts; a longer one would be refused as a bad request. */
export const DETAILS_TOPIC_MAX_CHARS = 200;
const KINDS: KnowledgeKind[] = ["competitors", "design", "decisions"];

const oneLine = (s: string) => s.replace(/[\s`]+/g, " ").trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The SessionStart line that tells every session in an app how to put something on its roadmap now. */
export function formatAddLine(addCommand: string): string {
  return `To put something on this app's roadmap now, run this, with the title and reason as JSON (plain words, no file names or decision numbers; keep the quoted <<'FWD' as is, so the shell leaves the text alone):\n${addCommand} <<'FWD'\n{"title": "…", "reason": "…"}\nFWD`;
}

/** The SessionStart line that tells a session how to take the app's next free roadmap item (D-079). */
export function formatNextLine(claimCommand: string, sessionId: string): string {
  return `When the person asks you to pick the next roadmap item, run \`${claimCommand} next --session ${sessionId}\`: it gives one no other session has.`;
}

/** True when there is nothing worth telling a session about. */
export function isEmptyToc(toc: NonNullable<KnowledgeToc>): boolean {
  return !toc.topics.length && !toc.moreTopics && !toc.competitors && !toc.brand && !toc.decisions;
}

/**
 * The few lines every session in the app starts with: names only, never content (spec §5.1).
 * Drops topics from the end (counted in "+N more") until the text fits in 600 characters.
 */
export function formatToc(toc: NonNullable<KnowledgeToc>, command: string): string {
  const topics = toc.topics.map((t) => `${clip(oneLine(t.topic), TOPIC_MAX_CHARS)}${t.old ? " (old)" : ""}`);
  const build = (shown: number) => {
    const more = toc.moreTopics + topics.length - shown;
    const research = shown || more
      ? `research on ${[topics.slice(0, shown).join(", "), more ? `+${more} more` : ""].filter(Boolean).join(" ")}`
      : "";
    const parts = [
      research,
      toc.competitors ? plural(toc.competitors, "competitor", "competitors") : "",
      toc.brand ? "brand" : "",
      toc.decisions ? plural(toc.decisions, "decision", "decisions") : "",
    ].filter(Boolean);
    return `fwdbuilder knows about ${clip(oneLine(toc.appName), 60)}: ${parts.join(" · ")}.\n`
      + `Before researching, comparing competitors or doing design work, run \`${command} <topic>\` `
      + "(or `competitors`, `design`, `decisions`) and build on it.";
  };
  for (let shown = topics.length; shown > 0; shown--) {
    const text = build(shown);
    if (text.length <= TOC_MAX_CHARS) return text;
  }
  return build(0);
}

/** `competitors`, `design`, `decisions` are kinds; anything else is a research topic; nothing lists every topic. */
export function parseDetailsArgs(argv: string[]): { kind: KnowledgeKind; topic: string | null } {
  const words = argv.map((a) => a.trim()).filter(Boolean);
  const first = words[0]?.toLowerCase();
  if (words.length === 1 && KINDS.includes(first as KnowledgeKind)) return { kind: first as KnowledgeKind, topic: null };
  const rest = first === "research" ? words.slice(1) : words;
  // The topic is sent: secrets scrubbed and home folders turned into ~, like every other text field.
  return { kind: "research", topic: rest.length ? stripHomePaths(scrub(rest.join(" "))).slice(0, DETAILS_TOPIC_MAX_CHARS).trimEnd() : null };
}
