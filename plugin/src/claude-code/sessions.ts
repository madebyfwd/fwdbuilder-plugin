import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Turn = {
  line: number;
  endByte: number; // byte offset just after this turn's line (including its newline)
  role: "user" | "assistant";
  text: string;
  cwd: string;
  branch: string | null;
  timestamp: string;
};
export type SessionFile = { externalId: string; path: string; mtimeMs: number; sizeBytes: number };
export type Checkpoint = { byte: number; line: number };

const BLOCK = 4 * 1024 * 1024;
const NEWLINE = 0x0a;
const UUID_FILE = /^(.+)\.jsonl$/;

export function listSessionFiles(
  projectsDir: string = path.join(os.homedir(), ".claude", "projects"),
): SessionFile[] {
  const out: SessionFile[] = [];
  let folders: fs.Dirent[];
  try {
    folders = fs.readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const folder of folders) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(projectsDir, folder.name);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const m = entry.isFile() ? UUID_FILE.exec(entry.name) : null;
      if (!m) continue;
      const p = path.join(dir, entry.name);
      const st = fs.statSync(p);
      out.push({ externalId: m[1], path: p, mtimeMs: st.mtimeMs, sizeBytes: st.size });
    }
  }
  return out;
}

const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const WRAPPER = /<(command-name|command-message|command-args|local-command-stdout|local-command-caveat)>[\s\S]*?<\/\1>/g;

function clean(text: string, role: "user" | "assistant"): string {
  let t = text.replace(REMINDER, "");
  if (role === "user") t = t.replace(WRAPPER, "");
  return t.trim();
}

const RESEARCH_PATH = /(^|\/)docs\/research\/.+\.md$|(research|pricing|competitor|analysis)[^/]*\.md$/i;
const BRAND_PATH = /(^|\/)(brand|logo|icon)[^/]*\/?[^/]*\.(svg|png|jpe?g|webp)$/i;
const FILE_CAP = 8000;

/** One piece per Write of a research file (content, capped) or a brand file (path only). */
export function fileWrites(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const out: string[] = [];
  for (const b of content) {
    if (!b || typeof b !== "object" || b.type !== "tool_use" || b.name !== "Write") continue;
    const p = b.input?.file_path;
    if (typeof p !== "string") continue;
    if (RESEARCH_PATH.test(p)) {
      const body = typeof b.input.content === "string" ? b.input.content : "";
      out.push(`[file written: ${p}]\n${body.slice(0, FILE_CAP)}`);
    } else if (BRAND_PATH.test(p)) {
      out.push(`[file written: ${p}]`);
    }
  }
  return out;
}

function textOf(content: unknown, role: "user" | "assistant"): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const b of content) {
    if (b && typeof b === "object" && b.type === "text" && typeof b.text === "string") parts.push(b.text);
  }
  if (role === "assistant") parts.push(...fileWrites(content));
  return parts.length ? parts.join("\n") : null;
}

/** Reads complete lines from `from` on. `block` is the read size; tests make it small to cross block edges. */
export function readTurns(
  file: string,
  from: Checkpoint,
  block: number = BLOCK,
): { turns: Turn[]; next: Checkpoint; firstTimestamp: string | null } {
  const turns: Turn[] = [];
  let firstTimestamp: string | null = null;
  let byte = from.byte;
  let line = from.line;

  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(block);
    let pending: Buffer = Buffer.alloc(0);
    let pos = from.byte;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, block, pos);
      if (n === 0) break;
      pos += n;
      let data = pending.length ? Buffer.concat([pending, buf.subarray(0, n)]) : Buffer.from(buf.subarray(0, n));
      let start = 0;
      for (let nl = data.indexOf(NEWLINE, start); nl !== -1; nl = data.indexOf(NEWLINE, start)) {
        const raw = data.toString("utf8", start, nl);
        // Count raw bytes, not re-encoded text: an invalid UTF-8 byte decodes to a 3-byte U+FFFD.
        byte += nl - start + 1;
        start = nl + 1;
        line += 1;
        let obj: any;
        try {
          obj = JSON.parse(raw);
        } catch {
          continue;
        }
        if (!obj || typeof obj !== "object") continue;
        const ts = typeof obj.timestamp === "string" ? obj.timestamp : null;
        if (ts && firstTimestamp === null) firstTimestamp = ts;
        const role = obj.type;
        if (role !== "user" && role !== "assistant") continue;
        if (role === "user" && (obj.isMeta || obj.isSidechain || obj.isCompactSummary)) continue;
        const text = textOf(obj.message?.content, role);
        if (text === null) continue;
        const cleaned = clean(text, role);
        if (!cleaned) continue;
        turns.push({
          line,
          endByte: byte,
          role,
          text: cleaned,
          cwd: typeof obj.cwd === "string" ? obj.cwd : "",
          branch: typeof obj.gitBranch === "string" ? obj.gitBranch : null,
          timestamp: ts ?? "",
        });
      }
      pending = data.subarray(start);
    }
  } finally {
    fs.closeSync(fd);
  }
  return { turns, next: { byte, line }, firstTimestamp };
}
