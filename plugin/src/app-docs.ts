import fs from "node:fs";
import path from "node:path";
import { scrub } from "./scrub.ts";

// The files "Draft from the code" reads (spec §5.1, D-022): only these four names, joined to the app's repo folder, each cut to
// 8,000 characters, missing ones skipped. Nothing outside the folder is ever read, even through a symlink.

export const APP_DOC_NAMES = ["docs/BRIEF.md", "README.md", "CLAUDE.md", "package.json"] as const;
const MAX_CHARS = 8_000;
const MAX_BYTES = MAX_CHARS * 4; // a UTF-8 character is at most 4 bytes

const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** The first of the app's linked folders that exists on this Mac (absolute paths only), or null. */
export function firstFolder(folders: string[]): string | null {
  return folders.find((f) => typeof f === "string" && path.isAbsolute(f) && isDir(f)) ?? null;
}

/** Reads at most MAX_BYTES of a file and returns its first 8,000 characters. */
export async function readCapped(file: string): Promise<string> {
  const h = await fs.promises.open(file, "r");
  try {
    const buf = Buffer.alloc(MAX_BYTES);
    const { bytesRead } = await h.read(buf, 0, MAX_BYTES, 0);
    return buf.subarray(0, bytesRead).toString("utf8").replace(/�$/, "").slice(0, MAX_CHARS);
  } finally {
    await h.close();
  }
}

/**
 * The app's four description files from `folder`, in a fixed order, each scrubbed and cut to 8,000 characters. A missing file,
 * a directory, or a path whose real location is outside the folder (a symlink out of it) is skipped. Never throws.
 */
export async function readAppDocs(folder: string | null): Promise<{ name: string; text: string }[]> {
  if (!folder || !path.isAbsolute(folder)) return [];
  let root: string;
  try {
    root = await fs.promises.realpath(folder);
    if (!(await fs.promises.stat(root)).isDirectory()) return [];
  } catch {
    return [];
  }
  const out: { name: string; text: string }[] = [];
  for (const name of APP_DOC_NAMES) {
    try {
      const real = await fs.promises.realpath(path.join(root, name));
      if (!real.startsWith(root + path.sep)) continue;
      if (!(await fs.promises.stat(real)).isFile()) continue;
      const text = scrub(await readCapped(real)).slice(0, MAX_CHARS).trim();
      if (text) out.push({ name, text });
    } catch {
      // missing or unreadable: skipped
    }
  }
  return out;
}
