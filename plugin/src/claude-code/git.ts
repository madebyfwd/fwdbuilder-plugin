import { execFileSync } from "node:child_process";
import type { Placement } from "../contract.ts";
import { portablePath } from "../paths.ts";

const cache = new Map<string, Placement>();

function git(cwd: string, args: string[], timeout: number): string | null {
  try {
    const out = execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

/**
 * Drops a login (`user:pass@`, `token@`) from a URL-style remote, up to the last `@` before the path,
 * so a password holding an `@` goes too. scp-style `git@host:path` is kept.
 */
export function stripRemoteLogin(remote: string): string {
  return remote.replace(/^([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/]{0,2000}@/i, "$1");
}

/**
 * Where a folder sits in git. Never throws; a missing folder or non-repo gives nulls. `timeout` is per git call (ms).
 * Folders come back in one spelling (portablePath): on Windows, Claude Code says `C:\Users\…` and git says `C:/Users/…`.
 */
export function gitPlacement(cwd: string, timeout = 5000): Placement {
  // No folder recorded: `git -C ""` would ask about the current folder instead, so don't ask at all.
  if (!cwd) return { cwd, repoRoot: null, remote: null };
  const hit = cache.get(cwd);
  if (hit) return { ...hit };
  const repoRoot = git(cwd, ["rev-parse", "--show-toplevel"], timeout);
  const rawRemote = repoRoot ? git(cwd, ["remote", "get-url", "origin"], timeout) : null;
  const remote = rawRemote ? stripRemoteLogin(rawRemote) : null;
  const placement: Placement = { cwd: portablePath(cwd), repoRoot: repoRoot ? portablePath(repoRoot) : null, remote };
  cache.set(cwd, placement);
  return { ...placement };
}

/** Current branch name; a detached HEAD or a non-repo gives null. */
export function gitBranch(cwd: string, timeout = 5000): string | null {
  if (!cwd) return null;
  const b = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], timeout);
  return b === "HEAD" ? null : b;
}
