import type { AddItemResult } from "./contract.ts";
import { capQuote, scrub } from "./scrub.ts";

export const TITLE_MAX = 80;
export const REASON_MAX = 200;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const clean = (s: string, max: number) => capQuote(oneLine(scrub(oneLine(s))), max);

/** `--title "…" --reason "…" [--force]`: one line each, secrets scrubbed, capped. */
export function parseAddItemArgs(argv: string[]): { title: string; reason: string; force: boolean } | { error: string } {
  let title = "";
  let reason = "";
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--title") title = argv[++i] ?? "";
    else if (a === "--reason") reason = argv[++i] ?? "";
    else if (a === "--force") force = true;
    else return { error: "Put the title and reason in single quotes: --title '…' --reason '…'" };
  }
  const t = clean(title, TITLE_MAX);
  if (!t) return { error: 'Give a title: --title "…"' };
  return { title: t, reason: clean(reason, REASON_MAX), force };
}

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "an earlier day";

/** One plain line for the session to relay. */
export function describeAddItem(r: AddItemResult): string {
  if (r.added) return `Added to ${r.appName}'s roadmap (Next): ${r.title}.`;
  if (r.reason === "no_app") return "This folder isn't part of an app in fwdbuilder yet, so nothing was added.";
  const again = "Run again with --force to add it anyway.";
  const { title, status, closedAt } = r.match;
  if (status === "done") return `Not added, done on ${day(closedAt)}: "${title}". ${again}`;
  if (status === "dismissed") return `Not added, you marked this not needed on ${day(closedAt)}: "${title}". ${again}`;
  return `Not added, already on the roadmap: "${title}". ${again}`;
}
