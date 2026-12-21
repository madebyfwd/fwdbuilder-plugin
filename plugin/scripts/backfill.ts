import "../src/cloud-proxy.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeAdapter } from "../src/claude-code/adapter.ts";
import type { AgentAdapter } from "../src/adapter.ts";
import type { SessionFile } from "../src/claude-code/sessions.ts";
import { createApi } from "../src/api.ts";
import { resolveApi } from "../src/auth.ts";
import { processTranscript, type RunState } from "../src/pipeline.ts";
import { clearCheckpoints, log } from "../src/state.ts";

const CONCURRENCY = 4;
const IDLE_MS = 10 * 60 * 1000;
const HEAD_BYTES = 64 * 1024;

const folderOf = (f: SessionFile) => path.basename(path.dirname(f.path));

/** First timestamp in the first 64 KB of the file, or null. Cheap: transcripts can be 100+ MB. */
function firstTimestamp(f: SessionFile): number | null {
  try {
    const fd = fs.openSync(f.path, "r");
    try {
      const buf = Buffer.alloc(HEAD_BYTES);
      const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
      for (const line of buf.subarray(0, n).toString("utf8").split("\n")) {
        const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(line);
        const t = m ? Date.parse(m[1]) : NaN;
        if (!Number.isNaN(t)) return t;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
  return null;
}

/** Groups files by project folder; each group oldest first (first timestamp, else mtime). */
export function planBackfill(files: SessionFile[]): SessionFile[][] {
  const groups = new Map<string, SessionFile[]>();
  for (const f of files) {
    const key = folderOf(f);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(f);
  }
  return [...groups.values()].map((g) =>
    g
      .map((f) => ({ f, t: firstTimestamp(f) ?? f.mtimeMs }))
      .sort((a, b) => a.t - b.t)
      .map((x) => x.f),
  );
}

/**
 * Folder name under ~/.claude/projects with the home-Dev prefix stripped (the bare Dev folder shows as ~/Dev).
 * Claude Code names the folder after the session's folder with every character other than a letter or digit
 * turned into "-": /Users/ana/Dev/app is -Users-ana-Dev-app, C:\Users\ana\Dev\app is C--Users-ana-Dev-app.
 */
export function displayName(f: SessionFile, home: string = os.homedir()): string {
  const folder = folderOf(f);
  const dev = `${home}/Dev`.replace(/[^A-Za-z0-9]/g, "-");
  if (folder === dev) return "~/Dev";
  return folder.startsWith(`${dev}-`) ? folder.slice(dev.length + 1) : folder;
}

/** Every transcript the adapter knows of, narrowed to project folders containing `only` when given. */
export function backfillFiles(adapter: Pick<AgentAdapter, "readSessions">, only?: string): SessionFile[] {
  const files = adapter.readSessions();
  return only ? files.filter((f) => folderOf(f).includes(only)) : files;
}

type Created = { items: number; questions: number; decisions: number; findings: number };

/** Knowledge mode only creates findings, so it reports those; the normal pass reports everything. */
export const fmtCreated = (c: Created, knowledge: boolean, designSent?: number) =>
  designSent !== undefined
    ? `+${designSent} design records`
    : knowledge
    ? `+${c.findings} findings`
    : `+${c.items} items, +${c.questions} questions, +${c.decisions} decisions, +${c.findings} findings`;

export type BackfillOptions = { fresh: boolean; knowledge: boolean; design: boolean; restart: boolean; only?: string };

/** Reads and checks the command line. Pure: touches no files and no server, so main() runs it before anything else. */
export function parseBackfillArgs(args: string[]): { ok: true; options: BackfillOptions } | { ok: false; error: string; code: number } {
  const fresh = args.includes("--fresh");
  const knowledge = args.includes("--knowledge");
  const design = args.includes("--design");
  const restart = args.includes("--restart");
  const onlyIdx = args.indexOf("--only");
  const only = onlyIdx >= 0 ? args[onlyIdx + 1] : undefined;
  if (onlyIdx >= 0 && !only) return { ok: false, error: "--only needs a project folder substring", code: 2 };
  if (knowledge && fresh) {
    return { ok: false, error: "--knowledge only adds findings and never wipes records, so it can't be combined with --fresh.", code: 1 };
  }
  if (design && !knowledge) return { ok: false, error: "--design only works with --knowledge (npm run backfill -- --knowledge --design).", code: 1 };
  if (restart && !knowledge) return { ok: false, error: "--restart only works with --knowledge.", code: 1 };
  if (fresh && only) {
    return { ok: false, error: "--fresh wipes records for every project, so it can't be combined with --only.", code: 1 };
  }
  return { ok: true, options: { fresh, knowledge, design, restart, only } };
}

async function main(): Promise<number> {
  const parsed = parseBackfillArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    return parsed.code;
  }
  const { fresh, knowledge, design, restart, only } = parsed.options;
  const fmt = (c: Created, n = 0) => fmtCreated(c, knowledge, design ? n : undefined);
  const target = resolveApi();
  if (!target.ok) {
    console.error(target.reason === "not-connected" ? "This computer isn't connected to fwdbuilder. Run /fwdbuilder:connect first." : `Not posting: ${target.detail}.`);
    return 1;
  }
  // A person runs this: it posts even while the hooks wait out a failed post.
  const api = createApi(undefined, { honorBackoff: false });
  const run: RunState = { spaceFull: false };
  if (fresh) {
    console.log("Quality marks on extracted records are deleted too.");
    await api.resetExtracted();
    clearCheckpoints();
  }

  if (knowledge && restart) clearCheckpoints(design ? "design" : "knowledge");

  const groups = planBackfill(backfillFiles(claudeCodeAdapter, only));
  const started = Date.now();
  const total = { sessions: 0, chunks: 0, created: { items: 0, questions: 0, decisions: 0, findings: 0 }, merged: 0, closed: 0, dropped: 0, failed: 0, locked: 0, design: 0 };

  async function runGroup(group: SessionFile[]) {
    const newest = group[group.length - 1];
    for (const file of group) {
      const status = file === newest && Date.now() - file.mtimeMs < IDLE_MS ? "idle" : "ended";
      const label = `${displayName(file)} ${file.externalId.slice(0, 8)}`;
      try {
        const r = await processTranscript(file, { adapter: claudeCodeAdapter, api, status, run, mode: design ? "design" : knowledge ? "knowledge" : "all" });
        if (r === "locked") {
          total.locked += 1;
          console.log(`${label} locked (another run is processing it)`);
          continue;
        }
        total.sessions += 1;
        total.chunks += r.chunks;
        total.created.items += r.created.items;
        total.created.questions += r.created.questions;
        total.created.decisions += r.created.decisions;
        total.created.findings += r.created.findings;
        total.merged += r.merged;
        total.closed += r.closed;
        total.dropped += r.dropped;
        total.design += r.design;
        console.log(`${label} ${r.chunks} chunks ${fmt(r.created, r.design)}, ${r.merged} merged, ${r.closed} closed, ${r.dropped} dropped`);
      } catch (e) {
        total.failed += 1;
        log(`backfill ${file.externalId} failed: ${e instanceof Error ? e.message : String(e)}`);
        console.log(`${label} FAILED (see ~/.fwdbuilder/log.txt)`);
      }
    }
  }

  const queue = [...groups];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let g = queue.shift(); g; g = queue.shift()) await runGroup(g);
    }),
  );

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `Total: ${total.sessions} sessions, ${total.chunks} chunks, ${fmt(total.created, total.design)}, ${total.merged} merged, ` +
      `${total.closed} closed, ${total.dropped} dropped, ${total.locked} locked, ${total.failed} failed in ${secs}s`,
  );
  if (run.spaceFull) console.log("Your space is full, so the rest was left for later. See ~/.fwdbuilder/log.txt.");
  return total.failed ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
