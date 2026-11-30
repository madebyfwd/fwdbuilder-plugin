import fs from "node:fs";
import path from "node:path";
import type { DesignRecord } from "./contract.ts";
import { stripHomePaths } from "./paths.ts";

export const BRAND_FILE_MAX_BYTES = 1024 * 1024;
const MIME: Record<string, string> = {
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
};

const isParent = (rel: string) => rel === ".." || rel.startsWith(`..${path.sep}`);
const web = (u: string) => /^https?:\/\//i.test(u);

/** `p` relative to `root` when it is inside it (lexically, or against the root's real path); null otherwise. */
function insideRepo(root: string, p: string): string | null {
  const roots = [root];
  try { roots.push(fs.realpathSync(root)); } catch {}
  for (const r of roots) {
    const rel = path.relative(r, path.resolve(r, p));
    if (rel && !isParent(rel) && !path.isAbsolute(rel)) return rel;
  }
  return null;
}

/**
 * Keeps a machine path off the wire. A logo's path becomes relative to the repo root, with "/" separators and no leading "./",
 * and `value` follows it. A logo link (http/https) stays as it is. A path outside the repo, or any path at all when the repo
 * is unknown, drops the record (null). Other kinds pass through.
 */
export function relativizeLogo(record: DesignRecord, repoRoot: string | null): DesignRecord | null {
  if (record.kind !== "logo") return record;
  if (web(record.value) && !record.repoPath) return record;
  const p = record.repoPath ?? record.value;
  let rel: string | null;
  if (path.isAbsolute(p)) rel = repoRoot ? insideRepo(repoRoot, p) : null;
  else if (/^[a-z][a-z0-9+.-]*:/i.test(p)) rel = null;
  else rel = repoRoot ? insideRepo(repoRoot, p) : null; // no repo, no reliable path
  if (!rel) return null;
  const posix = rel.split(path.sep).join("/");
  return { ...record, value: posix, repoPath: posix };
}

/**
 * Takes machine paths out of a record's quote and label (a quote is a verbatim transcript copy, often the
 * "[file written: /Users/…]" line): the repo root prefix goes, any other home folder becomes "~/".
 */
export function stripMachinePaths(record: DesignRecord, repoRoot: string | null): DesignRecord {
  const roots = new Set<string>();
  if (repoRoot) {
    roots.add(repoRoot);
    try { roots.add(fs.realpathSync(repoRoot)); } catch {}
  }
  const clean = (s: string) => {
    let t = s;
    // Longest first, so a root inside another is not left half-cut.
    for (const r of [...roots].sort((a, b) => b.length - a.length)) {
      const base = r.replace(/[\\/]+$/, "");
      if (base) t = t.split(`${base}/`).join("").split(`${base}${path.sep}`).join("");
    }
    return stripHomePaths(t);
  };
  return { ...record, quote: clean(record.quote), label: clean(record.label) };
}

/**
 * For a logo whose file sits inside the repo, reads it (at most 1 MB, an image type only) and puts it in `value`
 * as a `data:` URL. Anything else (no repo, outside it, a symlink that leads out, too big, wrong type, unreadable)
 * leaves `value` as it was, so the page shows the path. Never throws.
 */
export function attachBrandFile(record: DesignRecord, repoRoot: string | null): DesignRecord {
  if (record.kind !== "logo" || !record.repoPath || !repoRoot) return record;
  try {
    const root = fs.realpathSync(repoRoot);
    // realpath resolves ".." and symlinks, so the check below sees where the file really is.
    const real = fs.realpathSync(path.resolve(root, record.repoPath));
    const rel = path.relative(root, real);
    if (!rel || isParent(rel) || path.isAbsolute(rel)) return record;
    const mime = MIME[path.extname(real).toLowerCase()];
    if (!mime) return record;
    const stat = fs.statSync(real);
    if (!stat.isFile() || stat.size > BRAND_FILE_MAX_BYTES) return record;
    const bytes = fs.readFileSync(real);
    if (bytes.length > BRAND_FILE_MAX_BYTES) return record;
    return { ...record, value: `data:${mime};base64,${bytes.toString("base64")}` };
  } catch {
    return record;
  }
}
