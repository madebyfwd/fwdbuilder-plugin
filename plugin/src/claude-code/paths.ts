import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const projectsDir = (): string =>
  process.env.FWDBUILDER_PROJECTS_DIR ?? path.join(os.homedir(), ".claude", "projects");

export const isSessionId = (s: unknown): s is string => typeof s === "string" && /^[\w-]{1,100}$/.test(s);

/** An absolute .jsonl file whose real location (symlinks resolved) is under the Claude projects folder. */
export function isTranscriptPath(p: string): boolean {
  try {
    if (!path.isAbsolute(p) || !p.endsWith(".jsonl")) return false;
    const real = fs.realpathSync(p);
    const root = fs.realpathSync(projectsDir());
    return real.endsWith(".jsonl") && real.startsWith(root + path.sep) && fs.statSync(real).isFile();
  } catch {
    return false;
  }
}

/**
 * For status signals only: like isTranscriptPath, but the file may not exist yet (the first hook can fire
 * before Claude creates it). Then its parent folder must exist and sit under the projects folder.
 */
export function isTranscriptPathForSignal(p: string): boolean {
  try {
    if (!path.isAbsolute(p) || !p.endsWith(".jsonl")) return false;
    if (fs.existsSync(p) || fs.lstatSync(p, { throwIfNoEntry: false })) return isTranscriptPath(p);
    const parent = fs.realpathSync(path.dirname(p));
    const root = fs.realpathSync(projectsDir());
    return parent.startsWith(root + path.sep);
  } catch {
    return false;
  }
}
