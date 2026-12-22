import type { NeedsEffort, SessionNeeds } from "./contract.ts";
import { stripHomePaths } from "./paths.ts";
import { scrub } from "./scrub.ts";

// What Claude's last reply asks of the person (D-080), read here on their Mac when Claude stops. Only these short lines are sent,
// scrubbed and capped; the reply itself stays on the Mac (D-006). No AI: a reply that needs the person can end with one line,
//
//   » Quick yes: Yes, push it | Not yet · Know: Pushing puts it live. · Only you: Create the project; Add its keys
//
// and one without that line still counts when it ends with a question.

/** Limits; the server applies the same ones (NEEDS in apps/web/src/lib/schemas.ts). */
const MAX = { question: 300, reply: 200, replies: 4, know: 300, step: 200, steps: 10 } as const;
const EFFORT: Record<string, NeedsEffort> = { "quick yes": "quick", "pick one": "pick", "needs reading": "read" };
/** Replies longer than this are read from their end only. */
const TAIL = 20_000;

const clean = (s: string, max: number) => stripHomePaths(scrub(s)).replace(/\s+/g, " ").trim().slice(0, max).trim();

/** Plain words: markdown marks, list bullets and link addresses go. */
function plain(s: string): string {
  return s
    .replace(/!?\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, "$1")
    .replace(/^\s{0,8}(?:#{1,6}|>|[-*+]|\d{1,3}[.)])\s+/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The text's paragraphs, without code blocks and rules. */
const paragraphs = (text: string) =>
  text.replace(/^```[^\n]*\n[\s\S]*?(?:^```\s*$|$(?![\s\S]))/gm, "").split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !/^[-*_\s]+$/.test(p));

/** A bullet or a number, with its space: "**bold**" isn't one. */
const BULLET = /^\s*(?:[-*+]|\d{1,3}[.)])\s/;
const ENDS_ASKING = /\?["'”’)*_\s]*$/;

/** The questions of a paragraph, in order; each list item is read apart. Every step is linear: this runs in a hook, on any reply. */
function questionsIn(paragraph: string): string[] {
  const parts: string[] = [];
  for (const line of paragraph.split("\n")) {
    if (!parts.length || BULLET.test(line)) parts.push(line);
    else parts[parts.length - 1] += `\n${line}`;
  }
  return parts.flatMap((part) => plain(part).split(/(?<=[.!?]["'”’)*_]{0,3})\s+/))
    .filter((q) => ENDS_ASKING.test(q)).map((q) => q.replace(/^[*_]+|[*_]+$/g, "").trim()).filter((q) => q.length > 1);
}
const questionIn = (paragraph: string): string | null => questionsIn(paragraph).at(-1) ?? null;

/** The parts of a "»" line, or null when it isn't one. */
function readLine(line: string): Omit<SessionNeeds, "question"> | null {
  if (!line.startsWith("»")) return null;
  const out: Omit<SessionNeeds, "question"> = { effort: null, replies: [], know: null, steps: [] };
  let known = false;
  for (const part of line.slice(1).split(" · ")) {
    const m = /^\s*([A-Za-z ]{3,20}):\s*(.*)$/s.exec(part);
    if (!m) continue;
    const key = m[1].trim().toLowerCase();
    if (EFFORT[key]) {
      out.effort = EFFORT[key];
      out.replies = m[2].split(" | ").map((r) => clean(r, MAX.reply)).filter(Boolean).slice(0, MAX.replies);
    } else if (key === "know") out.know = clean(m[2], MAX.know) || null;
    else if (key === "only you") out.steps = m[2].split(";").map((s) => clean(s, MAX.step)).filter(Boolean).slice(0, MAX.steps);
    else if (key !== "new task") continue;
    known = true;
  }
  return known ? out : null;
}

/** A question put to the person, not one Claude asks itself and answers ("Why did it fail? The key had expired."). */
const TO_THEM = /\b(you|your|which|should (i|we)|shall (i|we)|want me|may i|can i|ok to|okay to|tu|vous|ton|ta|tes|votre|vos|quel|quelle|dois-je|je (le|la|les)|on (le|la|les))\b/i;
/** Asked without a question mark: "Let me know if you want me to deploy it". */
const ASKS_ANYWAY = /\b(let me know (if|whether|which|when|what)|tell me (if|whether|which|when|what)|dis-moi|dites-moi)\b(?!.{0,40}\b(anything else|questions|issues|problems)\b)/i;
/** A line under a question that belongs to its choices: a list's item or its second line, a table's row, "Option A". */
const isChoice = (line: string) => !line.trim() || BULLET.test(line) || /^\s*(\||[A-Za-z][.)]\s|(option|choice|choix)\s)/i.test(line) || /^\s{2,}\S/.test(line);

/**
 * The question a reply waits on: its last words; the one above the choices it ends with; or one put to the person in its last
 * paragraph. `undefined` when the reply holds one that may still wait for them, so it can't be said that nothing is asked.
 */
function endQuestion(body: string[]): string | null | undefined {
  const last = body.at(-1);
  if (!last) return null;
  if (ENDS_ASKING.test(last)) return questionIn(last);
  const lines = body.join("\n\n").split("\n");
  while (lines.length && isChoice(lines.at(-1)!)) lines.pop();
  const above = lines.join("\n").split(/\n\s*\n/).at(-1) ?? "";
  for (const p of ENDS_ASKING.test(above) ? [above, last] : [last]) {
    const q = questionIn(p);
    if (q && TO_THEM.test(q)) return q;
  }
  const maybe = body.some((p, i) => questionsIn(p).some((q) => i >= body.length - 3 || TO_THEM.test(q)));
  return maybe || ASKS_ANYWAY.test(plain(last)) ? undefined : null;
}

/**
 * What the reply needs from the person; null when nothing. `undefined` is "don't know": no reply to read (an older Claude Code
 * doesn't give it to the hook), or a question near its end that may be for them. The session then never counts as finished.
 */
export function needsFromReply(message: unknown): SessionNeeds | null | undefined {
  if (typeof message !== "string" || !message.trim()) return undefined;
  const text = message.slice(-TAIL).trimEnd();
  const cut = text.lastIndexOf("\n") + 1;
  const line = readLine(text.slice(cut).trim());
  const body = paragraphs(line ? text.slice(0, cut) : text);
  if (!line?.replies.length) {
    const q = endQuestion(body);
    // The steps are always sent; a question that may wait goes with them, or ticking the last step would make the session look finished.
    if (line?.steps.length) {
      const pending = q === undefined ? body.flatMap(questionsIn).filter((x) => TO_THEM.test(x)).at(-1) ?? null : q;
      return { ...line, question: pending && clean(pending, MAX.question) };
    }
    return q ? { question: clean(q, MAX.question), effort: null, replies: [], know: line?.know ?? null, steps: [] } : q === undefined ? undefined : null;
  }
  // The question is near the end, usually the last paragraph; without one, that paragraph says what the answers are about.
  let question: string | null = null;
  for (const p of body.slice(-3).reverse()) if ((question = questionIn(p))) break;
  question ??= body.length ? plain(body.at(-1)!) : null;
  return { ...line, question: question ? clean(question, MAX.question) || null : null };
}
