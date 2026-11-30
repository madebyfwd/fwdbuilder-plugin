import fs from "node:fs";
import os from "node:os";
import { claudeCodeAdapter } from "./claude-code/adapter.ts";
import { gitPlacement } from "./claude-code/git.ts";
import { projectsDir as defaultProjectsDir } from "./claude-code/paths.ts";
import { isAbsoluteFolder, portablePath } from "./paths.ts";
import { rememberRepo } from "./state.ts";

const EDGE_BYTES = 64 * 1024;
const CWD = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/g;

/** Distinct cwd values in the first and last 64 KB of a transcript. Cheap: transcripts can be 100+ MB. */
function cwdsIn(file: string, size: number): string[] {
  const found = new Set<string>();
  try {
    const fd = fs.openSync(file, "r");
    try {
      const starts = size <= 2 * EDGE_BYTES ? [0] : [0, size - EDGE_BYTES];
      for (const start of starts) {
        const len = Math.min(EDGE_BYTES, size - start);
        const buf = Buffer.alloc(len);
        const n = fs.readSync(fd, buf, 0, len, start);
        for (const m of buf.subarray(0, n).toString("utf8").matchAll(CWD)) {
          try {
            const cwd = JSON.parse(`"${m[1]}"`);
            if (typeof cwd === "string" && isAbsoluteFolder(cwd)) found.add(cwd);
          } catch {}
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
  return [...found];
}

/** Remembers every git repo that Claude transcripts were recorded in. Returns the repo roots remembered. */
export function discoverRepos(projectsDir: string = defaultProjectsDir(), home: string = os.homedir()): string[] {
  const homeReal = portablePath((() => { try { return fs.realpathSync(home); } catch { return home; } })());
  // A repo at or above home (say a dotfiles repo) would swallow every folder under it. Both sides are in
  // portablePath spelling, so "/" is the separator on every system.
  const tooBroad = (root: string) => homeReal === root || homeReal.startsWith(root.endsWith("/") ? root : root + "/");
  const cwds = new Set<string>();
  for (const f of claudeCodeAdapter.readSessions({ projectsDir })) {
    for (const c of cwdsIn(f.path, f.sizeBytes)) cwds.add(c);
  }
  const roots = new Set<string>();
  for (const cwd of cwds) {
    if (!fs.existsSync(cwd)) continue;
    const placement = gitPlacement(cwd);
    if (placement.repoRoot && !tooBroad(placement.repoRoot)) {
      rememberRepo(placement);
      roots.add(placement.repoRoot);
    }
  }
  return [...roots];
}
