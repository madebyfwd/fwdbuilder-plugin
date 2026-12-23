import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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

/** True only when it is certain that nothing in the folder is backed up by git: no repo above it, or a repo with no remote. Git too slow to answer is false. */
export function gitNoRemote(cwd: string, timeout = 5000): boolean {
  if (!cwd || !fs.existsSync(cwd)) return false;
  for (let dir = path.resolve(cwd); !fs.existsSync(path.join(dir, ".git")); dir = path.dirname(dir)) if (dir === path.dirname(dir)) return true;
  try {
    return execFileSync("git", ["-C", cwd, "remote"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout, windowsHide: true }).trim() === "";
  } catch {
    return false;
  }
}

/**
 * Whether everything in the folder is committed and pushed, so closing its session loses nothing: false with changed or new
 * files, or commits on no remote branch. Only what is checked out in this folder: not a stash, ignored files or other branches; null when it isn't a repo with a remote, or git didn't answer in time.
 */
export function gitSaved(cwd: string, timeout = 5000): boolean | null {
  if (!cwd || !gitPlacement(cwd, timeout).remote) return null;
  const run = (args: string[]): string | null => {
    try {
      return execFileSync("git", ["-C", cwd, ...args], {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
      }).trim();
    } catch {
      return null;
    }
  };
  const changed = run(["status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"]);
  if (changed === null) return null;
  if (changed) return false;
  const unpushed = run(["rev-list", "--max-count=1", "HEAD", "--not", "--remotes"]);
  return unpushed === null ? null : unpushed === "";
}
