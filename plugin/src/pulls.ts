import { execFileSync } from "node:child_process";
import type { BranchPull } from "./contract.ts";

const MAX_PULLS = 200;
const FIELDS = "number,title,headRefName,isDraft,isCrossRepository";

/** Runs `gh pr list` for one GitHub repo (named, so a clone with an `upstream` remote doesn't read that one), with the person's own GitHub sign-in; null when gh is missing, signed out, slow or refused. */
export function ghPulls(repoRoot: string, repo: string): string | null {
  try {
    return execFileSync("gh", ["pr", "list", "--repo", repo, "--state", "open", "--limit", String(MAX_PULLS), "--json", FIELDS], {
      cwd: repoRoot, encoding: "utf8", timeout: 8000, maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
  } catch {
    return null;
  }
}

/**
 * The repo's open pull requests by branch name (D-087), or null when they couldn't be read: "none" and "couldn't ask" differ.
 * One from a fork is left out: its branch isn't in this repo, and another branch here may have the same name.
 */
export function openPulls(repoRoot: string, remote: string | null, run: (repoRoot: string, repo: string) => string | null = ghPulls): Map<string, BranchPull> | null {
  const repo = /(?:^|[/@.])github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(remote ?? "")?.[1];
  if (!repo) return null;
  const raw = run(repoRoot, repo);
  if (raw === null) return null;
  try {
    const rows = JSON.parse(raw) as unknown;
    if (!Array.isArray(rows)) return null;
    const out = new Map<string, BranchPull>();
    for (const r of rows as Record<string, unknown>[]) {
      if (r?.isCrossRepository !== false || typeof r.headRefName !== "string" || typeof r.number !== "number") continue;
      // gh lists the newest first: it wins when a branch has two (into different branches).
      if (!out.has(r.headRefName)) out.set(r.headRefName, { number: r.number, title: typeof r.title === "string" ? r.title : "", draft: r.isDraft === true });
    }
    return out;
  } catch {
    return null;
  }
}
