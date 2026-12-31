import { shown } from "./add-item.ts";
import { isSessionId } from "./claude-code/paths.ts";
import type { ProgressPayload, ProgressResult } from "./contract.ts";
import { cleanLine, ITEM_ID, PROOF_MAX } from "./start-item.ts";

// How far the session's roadmap item has got (D-099): built, live, and done once someone saw it work.

export const PROGRESS_USAGE = "Use: progress.ts built|live|seen|proof --session <session id> [--item <item id>] [--pr <its pull request on GitHub>, with built], or next person|session with the same. "
  + "seen, proof and next need one line on stdin, through <<'FWD'.";
export const NEEDS_TEXT = ["seen", "proof", "next"];
const WHAT = ["built", "live", "seen", "proof", "next"];
const SEEN_MAX = 300;
const PULL = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[\w.-]+\/pull\/[1-9]\d{0,9}$/;

export function parseProgressArgs(argv: string[], text: string): ProgressPayload | { error: string } {
  const rest = [...argv];
  const take = (flag: string) => { const at = rest.indexOf(flag); return at < 0 ? undefined : rest.splice(at, 2)[1] ?? ""; };
  const externalId = take("--session"), itemId = take("--item"), prUrl = take("--pr");
  const [what, owner, ...more] = rest;
  if (!isSessionId(externalId) || (itemId !== undefined && !ITEM_ID.test(itemId)) || !WHAT.includes(what) || more.length) return { error: PROGRESS_USAGE };
  if (prUrl !== undefined && (what !== "built" || !PULL.test(prUrl))) return { error: PROGRESS_USAGE };
  if (what === "next" ? owner !== "person" && owner !== "session" : owner !== undefined) return { error: PROGRESS_USAGE };
  const line = NEEDS_TEXT.includes(what) ? cleanLine(text, what === "seen" ? SEEN_MAX : PROOF_MAX) : "";
  if (NEEDS_TEXT.includes(what) && !line) return { error: PROGRESS_USAGE };
  return { externalId, what: what as ProgressPayload["what"], text: line || null, owner: (owner as "person" | "session" | undefined) ?? null, itemId: itemId ?? null, ...(prUrl ? { prUrl } : {}) };
}

export function describeProgress(r: ProgressResult, what: ProgressPayload["what"]): string {
  if (!r.ok) return r.reason === "no_item" ? "Nothing was noted: this session has no roadmap item now, or that one was closed or is another session's." : "Nothing was noted: fwdbuilder doesn't know this session yet.";
  const title = `"${shown(r.title)}"`;
  if (what === "proof") return `Noted how we'll know ${title} works.`;
  if (what === "next") return `Noted the next step of ${title}.`;
  if (r.stage === "done") return `${title} is done: live, and seen working.`;
  if (r.stage === "live") return `${title} is live. It is not done until someone sees it work${r.proof ? `: "${shown(r.proof)}"` : ""}.`;
  if (r.pr === false) return `${title} is built, but its pull request wasn't noted: it isn't in a repo linked to this app in fwdbuilder. Tell the person.`;
  if (r.pr) return `${title} is built, and its pull request is noted. It is reviewed when reviews are on for this app. Don't merge it: the person says yes first.`;
  return `${title} is built. It stays open until it is live and someone saw it work.`;
}
