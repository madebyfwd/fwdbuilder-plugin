import type { AddItemResult } from "./contract.ts";
import { capQuote, scrub } from "./scrub.ts";
import { stripHomePaths } from "./paths.ts";

export const TITLE_MAX = 80;
export const REASON_MAX = 200;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
// Home folders go as ~, as in every other field: the title lands on a roadmap the whole space reads.
const clean = (s: string, max: number) => capQuote(oneLine(stripHomePaths(scrub(oneLine(s)))), max);

type Parsed = { title: string; reason: string; force: boolean } | { error: string };

const USAGE = "Send the title and reason as JSON in a quoted heredoc: <<'FWD' then {\"title\": \"…\", \"reason\": \"…\"} then FWD";

function finish(title: string, reason: string, force: boolean): Parsed {
  const t = clean(title, TITLE_MAX);
  if (!t) return { error: `Give a title. ${USAGE}` };
  return { title: t, reason: clean(reason, REASON_MAX), force };
}

/**
 * The safe form: `{"title": "…", "reason": "…", "force": false}` on stdin, sent through a quoted heredoc so the shell
 * expands nothing in it (an apostrophe, `$(…)` or a backtick in a title is just text).
 */
export function parseAddItemJson(text: string): Parsed {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { error: `That wasn't valid JSON. ${USAGE}` }; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: USAGE };
  const o = v as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return finish(str(o.title), str(o.reason), o.force === true);
}

/** The older form, kept for sessions started before the heredoc: `--title '…' --reason '…' [--force]`. */
export function parseAddItemArgs(argv: string[]): Parsed {
  let title = "";
  let reason = "";
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--title") title = argv[++i] ?? "";
    else if (a === "--reason") reason = argv[++i] ?? "";
    else if (a === "--force") force = true;
    else return { error: USAGE };
  }
  return finish(title, reason, force);
}

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "an earlier day";

// Titles and app names come back from the server and may be someone else's text: Claude reads this line, so keep it
// one short line with no backticks or double quotes (it is shown between them), never a block of text that could pass for instructions.
const SHOWN_MAX = 120;
export const shown = (s: string, max = SHOWN_MAX) => {
  const t = s.replace(/["\u201c\u201d\u201e\u201f\u00ab\u00bb\uff02]/g, "'").replace(/[\s`]+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** One plain line for the session to relay. */
export function describeAddItem(r: AddItemResult): string {
  if (r.added) return `Added to ${shown(r.appName)}'s roadmap (Later): ${shown(r.title)}.`;
  if (r.reason === "no_app") return "This folder isn't part of an app in fwdbuilder yet, so nothing was added.";
  const again = "Run again with \"force\": true to add it anyway.";
  const { status, closedAt } = r.match;
  const title = shown(r.match.title);
  if (status === "done") return `Not added, done on ${day(closedAt)}: "${title}". ${again}`;
  if (status === "dismissed") return `Not added, you marked this not needed on ${day(closedAt)}: "${title}". ${again}`;
  return `Not added, already on the roadmap: "${title}". ${again}`;
}
