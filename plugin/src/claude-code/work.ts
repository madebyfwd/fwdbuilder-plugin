import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gitSaved } from "./git.ts";

// What one session did, read from its transcript: when it worked, which files it wrote, and its last reply. Several sessions can share
// a folder, so changed files there only count against the session that changed them (D-093). Read in a background process, never in a hook.

export type Work = {
  /** From a prompt to the end of its answer, and background work until it reports, in ms. */
  spans: [number, number][];
  /** Full paths written with Claude's file tools. */
  wrote: Set<string>;
  /** Terminal commands that may write files. */
  commands: string[];
  /** The last reply; null when the person wrote after it, or Claude was stopped halfway. */
  reply: string | null;
};

const BLOCK = 4 * 1024 * 1024;
function* linesOf(file: string): Generator<string> {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(BLOCK);
    let rest: Buffer[] = [];
    for (let n; (n = fs.readSync(fd, buf, 0, BLOCK, null)) > 0; ) {
      const data = buf.subarray(0, n);
      let from = 0;
      for (let nl = data.indexOf(10); nl !== -1; nl = data.indexOf(10, from)) {
        yield Buffer.concat([...rest, data.subarray(from, nl)]).toString("utf8");
        rest = [];
        from = nl + 1;
      }
      if (from < n) rest.push(Buffer.from(data.subarray(from)));
    }
    if (rest.length) yield Buffer.concat(rest).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

const WRITES = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
/** A command that can change a file. Wide on purpose: a wrong yes only leaves the session among the ones to check. */
const MAY_WRITE = />|\b(sed|perl|tee|mv|cp|rm|touch|install|patch|truncate|ditto|rsync|unzip|tar|curl|wget|write\w*|open|git\s+(apply|checkout|restore|stash|mv|rm|merge|pull|cherry-pick|revert|reset))\b/;
/** Output thrown away or joined to another one writes no file. */
const TO_NOWHERE = /[\d&]?>{1,2}\s*(\/dev\/null|&\d)/g;
/** Claude Code hands Claude what ran in the background as a message of this kind: the session worked meanwhile. */
const FROM_BACKGROUND = /^\s*<(task-notification|agent-message)\b/;

/** What a local command leaves (/exit, /plugin, a ! command): the person using Claude Code, not writing to Claude. A command Claude answers gets its reply next. */
const LOCAL = /^\s*<(command-(name|message|args)|local-command-\w+|bash-(input|stdout|stderr))\b/;

type Block = { type?: string; text?: string; name?: string; input?: Record<string, unknown> };
const blocksOf = (content: unknown): Block[] =>
  typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.filter((b) => b && typeof b === "object") : [];

function addWrites(blocks: Block[], cwd: string, work: Work): void {
  for (const b of blocks) {
    if (b.type !== "tool_use") continue;
    const file = b.input?.file_path ?? b.input?.notebook_path;
    if (WRITES.has(b.name ?? "") && typeof file === "string") work.wrote.add(path.resolve(cwd || "/", file));
    else if (typeof b.input?.command === "string" && MAY_WRITE.test(b.input.command.replace(TO_NOWHERE, ""))) work.commands.push(b.input.command);
  }
}

/** The transcripts of the session's helpers, kept in a folder next to its own. */
function helperFiles(transcript: string): string[] {
  const dir = path.join(transcript.replace(/\.jsonl$/, ""), "subagents");
  try {
    return (fs.readdirSync(dir, { recursive: true }) as string[]).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

function parse(line: string): any {
  try {
    const o = JSON.parse(line);
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
}

/** Null when the transcript can't be read. */
export function readWork(transcript: string): Work | null {
  const work: Work = { spans: [], wrote: new Set(), commands: [], reply: null };
  try {
    let start: number | null = null, end = 0, resting = true, command: number | null = null;
    for (const line of linesOf(transcript)) {
      if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
      const o = parse(line);
      if (o?.type !== "user" && o?.type !== "assistant") continue;
      const at = Date.parse(o.timestamp);
      const blocks = blocksOf(o.message?.content);
      if (o.type === "assistant") addWrites(blocks, typeof o.cwd === "string" ? o.cwd : "", work);
      if (o.isSidechain || Number.isNaN(at)) continue;
      const text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim();
      // Notes Claude Code adds by itself aren't the person writing.
      const note = o.type === "user" && (o.isMeta || o.isCompactSummary);
      if (o.type === "user" && resting && LOCAL.test(text)) { command ??= at; continue; }
      const began = o.type === "user" ? (note || FROM_BACKGROUND.test(text) ? null : at) : command;
      if (resting && (start === null || began !== null)) {
        if (start !== null) work.spans.push([start, end]);
        start = began ?? at;
      }
      command = null;
      end = Math.max(end, at);
      if (o.type === "assistant") {
        const calls = blocks.some((b) => b.type === "tool_use");
        resting = !calls;
        if (calls) work.reply = null;
        else if (text) work.reply = text;
      } else if (!note) {
        resting = false;
        work.reply = null;
      }
    }
    if (start !== null) work.spans.push([start, end]);
    for (const f of helperFiles(transcript)) {
      let from = Infinity, to = 0;
      for (const line of linesOf(f)) {
        const o = parse(line);
        const at = Date.parse(o?.timestamp);
        if (!Number.isNaN(at)) { from = Math.min(from, at); to = Math.max(to, at); }
        if (o?.type === "assistant") addWrites(blocksOf(o.message?.content), typeof o.cwd === "string" ? o.cwd : "", work);
      }
      if (to) work.spans.push([from, to]);
    }
    return work;
  } catch {
    return null;
  }
}

/** Whether a command names this file: by its name alone, or by a path that can be it ("docs/README.md" isn't "plugin/README.md"). */
function names(command: string, file: string): boolean {
  const name = path.basename(file);
  for (let i = command.indexOf(name); i >= 0; i = command.indexOf(name, i + 1)) {
    if (/^\.?[\w-]/.test(command.slice(i + name.length, i + name.length + 2))) continue; // a longer name
    const before = /[^\s"'`=<>|;:,()&]*$/.exec(command.slice(Math.max(0, i - 500), i))![0];
    // What comes before a folder only the shell knows ($DIR, ~, ..) is left out.
    const token = before.replace(/^.*(\$\{?\w+\}?|~|\.\.?)\//, "") + name;
    if (token.startsWith("/") ? token === file : file.endsWith(`/${token}`)) return true;
  }
  return false;
}

/** Clocks and slow disks: this close to the session's work still counts as its own. */
const SLACK_MS = 10_000;
const FILES_MAX = 500;
const TIMEOUT_MS = 10_000;

/**
 * Whether everything this session did in the folder is committed and pushed. Like gitSaved, but changed files and commits that can't be
 * this session's don't count: made while it wasn't working, and not named by anything it wrote. When in doubt they are its own.
 */
export function sessionSaved(cwd: string, work: Work): boolean | null {
  const all = gitSaved(cwd, TIMEOUT_MS);
  if (all !== false || work.spans.length === 0) return all;
  const during = (ms: number) => work.spans.some(([a, b]) => ms >= a - SLACK_MS && ms <= b + SLACK_MS);
  const git = (...args: string[]) => execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  try {
    const commits = git("log", "--format=%ct", "HEAD", "--not", "--remotes").split("\n").filter(Boolean);
    if (commits.some((c) => during(Number(c) * 1000))) return false;
    const root = fs.realpathSync(git("rev-parse", "--show-toplevel").trim());
    const wrote = new Set([...work.wrote].map((f) => {
      try { return fs.realpathSync(f); } catch { return f; }
    }));
    const entries = git("status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none").split("\0").filter(Boolean);
    if (entries.length > FILES_MAX) return false;
    for (const e of entries) {
      // With every file listed, a folder is a repo of its own, such as another session's worktree: its work is saved, or not, there.
      if (e.endsWith("/")) continue;
      const file = path.join(root, e.slice(3));
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      // A deleted file leaves no time to go by.
      if (!st || during(st.mtimeMs) || wrote.has(file)) return false;
      if (work.commands.some((c) => names(c, file))) return false;
    }
    return true;
  } catch {
    return false;
  }
}
