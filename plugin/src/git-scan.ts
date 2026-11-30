import { execFileSync } from "node:child_process";
import { stripRemoteLogin } from "./claude-code/git.ts";

export type ScanCommit = { sha: string; committedAt: string; subject: string };
/** `subject` is the tip commit's subject (the local tip when there is one); null when git gives none. */
export type ScanBranch = { name: string; pushed: boolean; lastCommitAt: string; ahead: number; subject: string | null };
export type RepoScan = {
  repoRoot: string;
  remote: string | null;
  shippingBranch: string;
  localOnly: boolean;
  /** Local `YYYY-MM-DD` to commits, newest first. */
  days: Record<string, ScanCommit[]>;
  /** Not merged into the shipping ref, excluding the shipping branch. */
  branches: ScanBranch[];
  /** Commits on local `<shipping>` not on `origin/<shipping>`; 0 without a remote. */
  unpushed: number;
};

const SEP = "\x1f";

function git(cwd: string, args: string[], timeout = 5000): string | null {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim();
  } catch {
    return null;
  }
}

/** The local-time-zone date (`YYYY-MM-DD`) of an instant, in the process time zone. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const refExists = (cwd: string, ref: string) => git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !== null;

/** Settings override, then the target of origin/HEAD, then main, then master; the first that exists here or on origin. */
function resolveShippingBranch(cwd: string, override: string | null): string | null {
  const head = git(cwd, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  const candidates = [override, head?.replace(/^refs\/remotes\/origin\//, "") ?? null, "main", "master"];
  for (const name of candidates) {
    if (name && (refExists(cwd, `refs/remotes/origin/${name}`) || refExists(cwd, `refs/heads/${name}`))) return name;
  }
  return null;
}

/** Why scanRepo returned null: no commits at all, no shipping branch to count from, or git failed. */
export function whyNoScan(repoRoot: string, shippingOverride: string | null): "no-commits" | "no-shipping-branch" | "scan-failed" {
  if (!refExists(repoRoot, "HEAD")) return "no-commits";
  return resolveShippingBranch(repoRoot, shippingOverride) ? "scan-failed" : "no-shipping-branch";
}

/** What shipped by day, what is still on branches, and what is unpushed. Null for a non-repo or a repo with no commits. */
export function scanRepo(
  repoRoot: string,
  opts: { sinceDays: number; shippingOverride: string | null; fetch: boolean; now?: Date },
): RepoScan | null {
  if (git(repoRoot, ["rev-parse", "--git-dir"]) === null) return null;
  if (opts.fetch) git(repoRoot, ["fetch", "--quiet", "--no-tags", "--prune", "origin"], 20_000);

  const shippingBranch = resolveShippingBranch(repoRoot, opts.shippingOverride);
  if (!shippingBranch) return null;

  const remoteRef = `refs/remotes/origin/${shippingBranch}`;
  const localRef = `refs/heads/${shippingBranch}`;
  const onOrigin = refExists(repoRoot, remoteRef);
  const hasLocal = refExists(repoRoot, localRef);
  const ref = onOrigin ? remoteRef : localRef;

  const rawRemote = git(repoRoot, ["remote", "get-url", "origin"]);
  const remote = rawRemote ? stripRemoteLogin(rawRemote) : null;

  // Local midnight `sinceDays` days ago, so the oldest day in the window is a whole day (a partial one would hash differently).
  const now = opts.now ?? new Date();
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - opts.sinceDays).toISOString();
  const log = git(repoRoot, ["log", ref, `--since=${since}`, `--format=%H${"%x1f"}%cI${"%x1f"}%s`]);
  if (log === null) return null;
  const days: Record<string, ScanCommit[]> = {};
  for (const line of log.split("\n")) {
    const [sha, committedAt, ...rest] = line.split(SEP);
    if (!sha || !committedAt) continue;
    (days[localDay(committedAt)] ??= []).push({ sha, committedAt, subject: rest.join(SEP) });
  }

  // Branches not merged into the shipping ref; a name on both sides is one branch.
  const refs = git(repoRoot, [
    "for-each-ref", `--no-merged=${ref}`, "refs/heads", "refs/remotes/origin",
    `--format=%(refname)${SEP}%(committerdate:unix)${SEP}%(contents:subject)`,
  ]) ?? "";
  const found = new Map<string, { local: boolean; remote: boolean; at: number; subject: string | null }>();
  for (const line of refs.split("\n")) {
    const [full, unix, ...rest] = line.split(SEP);
    if (!full) continue;
    const isRemote = full.startsWith("refs/remotes/origin/");
    const name = full.replace(/^refs\/(heads|remotes\/origin)\//, "");
    if (name === "HEAD" || name === shippingBranch) continue;
    const entry = found.get(name) ?? { local: false, remote: false, at: 0, subject: null };
    const subject = rest.join(SEP) || null;
    // The local tip holds the newest work, so its subject wins over the remote one.
    if (isRemote) { entry.remote = true; if (!entry.local) entry.subject = subject; }
    else { entry.local = true; entry.subject = subject; }
    entry.at = Math.max(entry.at, Number(unix) || 0);
    found.set(name, entry);
  }
  const branches: ScanBranch[] = [];
  for (const [name, e] of found) {
    // Count from the local branch when there is one: it holds the newest work.
    const tip = e.local ? `refs/heads/${name}` : `refs/remotes/origin/${name}`;
    const ahead = Number(git(repoRoot, ["rev-list", "--count", `${ref}..${tip}`])) || 0;
    branches.push({ name, pushed: e.remote, lastCommitAt: new Date(e.at * 1000).toISOString(), ahead, subject: e.subject });
  }
  branches.sort((a, b) => b.lastCommitAt.localeCompare(a.lastCommitAt));

  const unpushed = onOrigin && hasLocal ? Number(git(repoRoot, ["rev-list", "--count", `${remoteRef}..${localRef}`])) || 0 : 0;

  return { repoRoot, remote, shippingBranch, localOnly: !onOrigin, days, branches, unpushed };
}
