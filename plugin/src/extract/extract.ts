import type { ClaudeRunner, ExtractResult } from "../adapter.ts";
import type { Chunk } from "../chunk.ts";
import type { ContextResponse, DesignRecord, ExtractedRecords, QuestionBrief } from "../contract.ts";
import { capQuote, quoteFound, scrub } from "../scrub.ts";
import { buildPrompt, EXTRACTION_SCHEMA } from "./prompt.ts";
import type { ExtractMode, RawExtraction } from "./prompt.ts";
import { runClaude } from "./run-claude.ts";

// Required string fields of each top-level list ("" = the list holds plain strings).
const SHAPE: Record<Exclude<keyof RawExtraction, "design" | "did">, string[]> = {
  items: ["title", "reason", "quote"],
  questions: ["text", "quote"],
  decisions: ["text", "why", "quote"],
  closedItems: ["ref", "quote"],
  answeredQuestions: ["ref", "answer", "quote"],
  workingOnRefs: [""],
  findings: ["topic", "summary", "details", "quote"],
};

/** Throws when the model's output does not have the shape the rest of the code relies on. */
function assertShape(raw: unknown): asserts raw is RawExtraction {
  const bad = (field: string) => new Error(`extractor returned malformed output: ${field}`);
  if (typeof raw !== "object" || raw === null) throw bad("root");
  const r = raw as Record<string, unknown>;
  for (const [list, fields] of Object.entries(SHAPE)) {
    const rows = r[list];
    if (!Array.isArray(rows)) throw bad(list);
    for (const row of rows) {
      for (const f of fields) {
        const v = f ? (row as Record<string, unknown> | null)?.[f] : row;
        if (typeof v !== "string") throw bad(f ? `${list}.${f}` : list);
      }
    }
  }
  for (const f of r.findings as Record<string, unknown>[]) {
    if (!Array.isArray(f.sources) || f.sources.some((s) => typeof s !== "string")) throw bad("findings.sources");
    if (f.informsRefs != null && (!Array.isArray(f.informsRefs) || f.informsRefs.some((s) => typeof s !== "string"))) throw bad("findings.informsRefs");
    if (f.replacesRef != null && typeof f.replacesRef !== "string") throw bad("findings.replacesRef");
    if (f.competitor != null && typeof f.competitor !== "string") throw bad("findings.competitor");
  }
  if (r.did != null && typeof r.did !== "string") throw bad("did");
  if (r.design != null) {
    if (!Array.isArray(r.design)) throw bad("design");
    for (const d of r.design as Record<string, unknown>[]) {
      for (const f of ["kind", "label", "value", "quote"]) if (typeof d?.[f] !== "string") throw bad(`design.${f}`);
      if (d.repoPath != null && typeof d.repoPath !== "string") throw bad("design.repoPath");
    }
  }
  for (const d of r.decisions as Record<string, unknown>[]) {
    if (d.optionsConsidered != null && typeof d.optionsConsidered !== "string") throw bad("decisions.optionsConsidered");
  }
  for (const a of r.answeredQuestions as { decision?: Record<string, unknown> | null }[]) {
    if (a.decision == null) continue;
    if (typeof a.decision.text !== "string") throw bad("answeredQuestions.decision.text");
    if (typeof a.decision.why !== "string") throw bad("answeredQuestions.decision.why");
  }
}

/**
 * Extract records from one chunk. Keeps only records whose quote is really in the chunk and
 * whose refs point at a known open item or question, then scrubs every outgoing string.
 */
export async function extractChunk(
  chunk: Chunk,
  context: ContextResponse,
  runner: ClaudeRunner = runClaude,
  mode: ExtractMode = "all",
): Promise<ExtractResult> {
  const { prompt, refs } = buildPrompt(chunk, context, mode);
  const raw = await runner(prompt, EXTRACTION_SCHEMA);
  assertShape(raw);
  let dropped = 0;

  // The quote check runs on the raw quote: scrubbing first would turn secrets into
  // "[redacted]", which is not in the chunk text.
  const keep = <T extends { quote: string }>(rows: T[]): T[] =>
    rows.filter((r) => quoteFound(r.quote, chunk.text) || (dropped++, false));
  const known = <T extends { ref: string }>(rows: T[]): (T & { id: string })[] =>
    rows.flatMap((r) => {
      const id = refs.get(r.ref);
      if (!id) return (dropped++, []);
      return [{ ...r, id }];
    });
  const quote = (q: string) => capQuote(scrub(q));
  const opt = (s: string | null) => (s == null ? null : scrub(s));

  const cap = (s: string, n: number) => scrub(s).slice(0, n);
  const refId = (ref: string | null | undefined, prefix: string) =>
    ref && ref.startsWith(prefix) ? refs.get(ref) ?? null : null;
  // Trimmed before the cut, so leading spaces can't leave a blank topic or summary.
  const line = (s: string, n: number) => scrub(s).trim().slice(0, n).trim();
  // A question's brief (D-059): each line capped at 300 characters (the server's limit); "" or a missing line is
  // null, and a brief with no line at all is null.
  const briefLine = (s: unknown) => (typeof s === "string" ? line(s, 300) || null : null);
  const briefOf = (b: unknown): QuestionBrief | null => {
    if (typeof b !== "object" || b === null) return null;
    const r = b as Record<string, unknown>;
    const brief = { ledTo: briefLine(r.ledTo), intent: briefLine(r.intent), recommendation: briefLine(r.recommendation), lookAt: briefLine(r.lookAt) };
    return Object.values(brief).some((v) => v !== null) ? brief : null;
  };
  // Checked after scrubbing: a redaction can make a URL longer.
  const web = (u: string) => /^https?:\/\//i.test(u) && u.length <= 500;
  // The server rejects a whole payload for a blank topic, more than 10 findings, a source over 500 characters
  // or more than 10 informed questions, so enforce all of them here.
  const findings = keep(raw.findings).map((f) => ({
    // Missing or unknown kinds count as market, the Research page's main group.
    kind: f.kind === "technical" ? "technical" as const : "market" as const,
    topic: line(f.topic, 60),
    summary: line(f.summary, 200),
    details: cap(f.details, 4000),
    sources: f.sources.map((u) => scrub(u)).filter(web).slice(0, 5),
    quote: quote(f.quote),
    replacesId: refId(f.replacesRef, "f"),
    informsQuestionIds: [...new Set((f.informsRefs ?? []).flatMap((ref) => { const id = refId(ref, "q"); return id ? [id] : []; }))].slice(0, 10),
    competitor: f.competitor ? cap(f.competitor, 80) || null : null,
  })).filter((f) => f.topic && f.summary).slice(0, 10);

  // The server drops a design record whose value is wrong, so check here too: hex colour, font name,
  // http(s) board link, and for a logo a repo path or http(s) link (the file itself is read later by attachBrandFile).
  const design: DesignRecord[] = keep(raw.design ?? []).flatMap((d) => {
    const kind = d.kind;
    const label = line(d.label, 60);
    const value = scrub(d.value).trim();
    const repoPath = d.repoPath ? scrub(d.repoPath).trim().slice(0, 500) || null : null;
    const ok =
      kind === "colour" ? /^#[0-9a-f]{6}$/i.test(value)
      : kind === "font" ? value.length > 0 && value.length <= 100
      : kind === "board" ? web(value)
      : kind === "logo" ? value.length > 0 && value.length <= 500 && (web(value) || !/^[a-z][a-z0-9+.-]*:/i.test(value))
      : false;
    if (!ok) return (dropped++, []);
    return [{
      kind, label, value: kind === "colour" ? value.toLowerCase() : value,
      repoPath: kind === "logo" ? repoPath : null, quote: quote(d.quote),
    }];
  }).slice(0, 10);

  if (mode === "design") {
    return {
      records: { items: [], questions: [], decisions: [], closedItems: [], answeredQuestions: [], workingOnItemIds: [], findings: [], design },
      dropped,
    };
  }

  if (mode === "knowledge") {
    // One parser serves both modes: anything that is not a finding is discarded here.
    return {
      records: { items: [], questions: [], decisions: [], closedItems: [], answeredQuestions: [], workingOnItemIds: [], findings, design: [] },
      dropped,
    };
  }

  const records: ExtractedRecords = {
    items: keep(raw.items).map((r) => ({ title: scrub(r.title), reason: scrub(r.reason), quote: quote(r.quote) })),
    questions: keep(raw.questions).map((r) => ({
      text: scrub(r.text), quote: quote(r.quote), kind: r.kind === "product" ? "product" as const : "technical" as const,
      brief: briefOf(r.brief),
    })),
    decisions: keep(raw.decisions).map((r) => ({
      text: scrub(r.text), why: scrub(r.why), optionsConsidered: opt(r.optionsConsidered), quote: quote(r.quote),
    })),
    // Close and answer quotes are only checked here, never sent: the server has no use for them.
    closedItems: known(keep(raw.closedItems)).map((r) => ({ id: r.id })),
    answeredQuestions: known(keep(raw.answeredQuestions)).map((r) => ({
      id: r.id,
      answer: scrub(r.answer),
      decision: r.decision ? { text: scrub(r.decision.text), why: scrub(r.decision.why), quote: quote(r.quote) } : null,
    })),
    workingOnItemIds: [
      ...new Set(known(raw.workingOnRefs.map((ref) => ({ ref }))).map((r) => r.id)),
    ],
    findings,
    design,
  };
  return { records, dropped, did: /[\p{L}\p{N}]/u.test(raw.did ?? "") ? line(raw.did!, 300) || null : null };
}
