import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ClaudeRunner } from "./adapter.ts";
import type { FwdApi } from "./api.ts";
import { isCloudSession } from "./auth.ts";
import type { RepoSyncPayload, RepoSyncResponse } from "./contract.ts";
import { scanRepo, whyNoScan } from "./git-scan.ts";
import { openPulls } from "./pulls.ts";
import { stripHomePaths } from "./paths.ts";
import { scrub } from "./scrub.ts";
import { summarizeDay } from "./ship/summarize.ts";
import { fwdHome, knownRepos, log, withLock } from "./state.ts";

const THROTTLE_MS = 10 * 60 * 1000;
const MAX_SUBJECTS = 200;
const MAX_SUBJECT_CHARS = 200;

type SyncTimes = { syncedAt: string | null; fetchedAt: string | null };
const syncFile = () => path.join(fwdHome(), "sync.json");

function readTimes(repoRoot: string): SyncTimes {
  try {
    const all = JSON.parse(fs.readFileSync(syncFile(), "utf8"));
    const t = all?.[repoRoot];
    return {
      syncedAt: typeof t?.syncedAt === "string" ? t.syncedAt : null,
      fetchedAt: typeof t?.fetchedAt === "string" ? t.fetchedAt : null,
    };
  } catch {
    return { syncedAt: null, fetchedAt: null };
  }
}

function writeTimes(repoRoot: string, t: SyncTimes): void {
  try {
    let all: Record<string, SyncTimes> = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(syncFile(), "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) all = parsed;
    } catch {}
    all[repoRoot] = t;
    const target = syncFile();
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
    fs.renameSync(tmp, target);
    fs.chmodSync(target, 0o600);
  } catch (e) {
    log(`sync.json: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const ageMs = (iso: string | null, now: Date) => (iso ? now.getTime() - Date.parse(iso) : Infinity);

const MAX_BRANCHES = 500;

/** The server accepts at most 500 branches; keep the most recently active. */
export function capBranches<T extends { lastCommitAt: string }>(branches: T[]): T[] {
  return [...branches].sort((a, b) => b.lastCommitAt.localeCompare(a.lastCommitAt)).slice(0, MAX_BRANCHES);
}

export type SyncReason = "not-linked" | "no-commits" | "no-shipping-branch" | "scan-failed";

/** `reason` says why nothing was stored: no code link on the server, or the repo could not be scanned (no commits, no shipping branch, git failed). */
export type SyncResult = RepoSyncResponse & { reason?: SyncReason };

export type SyncDeps = { api: FwdApi; runner?: ClaudeRunner; force?: boolean; sinceDays?: number; now?: Date; /** Reads the open pull requests; tests replace it. */ pulls?: typeof openPulls };

/**
 * Scans one repo, summarizes the days that changed, and sends the result. Never from a cloud session (D-066): its fresh
 * clone would replace the folder, unpushed count and branches the person's Mac reported. What it pushed shows at the Mac's next sync.
 */
export async function syncRepo(repoRoot: string, deps: SyncDeps): Promise<SyncResult | "skipped" | "locked"> {
  if (isCloudSession()) return "skipped";
  const now = deps.now ?? new Date();
  const before = readTimes(repoRoot);
  if (!deps.force && ageMs(before.syncedAt, now) < THROTTLE_MS) return "skipped";

  return withLock(`repo:${sha256(repoRoot)}`, async (touch) => {
    const remote = knownRepos().find((r) => r.repoRoot === repoRoot)?.remote ?? null;
    const placement = { cwd: repoRoot, repoRoot, remote };
    const ctx = await deps.api.repoContext(placement);
    const times = readTimes(repoRoot); // re-read under the lock
    const nothing = (reason: SyncReason): SyncResult => ({ stored: false, days: 0, closed: 0, reason });
    if (!ctx.codeLinkId) {
      writeTimes(repoRoot, { ...times, syncedAt: now.toISOString() });
      return nothing("not-linked");
    }

    const doFetch = ageMs(times.fetchedAt, now) >= THROTTLE_MS;
    const scan = scanRepo(repoRoot, {
      sinceDays: deps.sinceDays ?? (ctx.days.length === 0 ? 30 : 3),
      shippingOverride: ctx.shippingOverride,
      fetch: doFetch,
      now,
    });
    touch();
    const fetchedAt = doFetch ? now.toISOString() : times.fetchedAt;
    if (doFetch) writeTimes(repoRoot, { ...times, fetchedAt });
    if (!scan) {
      writeTimes(repoRoot, { syncedAt: now.toISOString(), fetchedAt });
      return nothing(whyNoScan(repoRoot, ctx.shippingOverride));
    }

    const known = new Map(ctx.days.map((d) => [d.day, d.shas]));
    const days: RepoSyncPayload["days"] = [];
    for (const [day, commits] of Object.entries(scan.days)) {
      if (commits.length === 0) continue;
      const shas = sha256(commits.map((c) => c.sha).sort().join("\n"));
      // Today is re-hashed like any other day (it may have gained commits); only an identical hash is skipped.
      if (known.get(day) === shas) continue;
      touch();
      const subjects = commits.slice(0, MAX_SUBJECTS).map((c) => stripHomePaths(scrub(c.subject)).slice(0, MAX_SUBJECT_CHARS));
      try {
        const { lines, closedItemIds } = await summarizeDay(
          { app: ctx.appName, day, subjects, openItems: ctx.openItems }, deps.runner);
        days.push({ day, shas, commitCount: commits.length, subjects, lines, closedItemIds });
      } catch (e) {
        // Not sent, so the server keeps no hash for this day and the next sync tries again.
        log(`summarize ${day} for ${repoRoot} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // Asked when git fetches, so both tell the same moment. Without an answer the server keeps what it had.
    const pulls = doFetch && scan.branches.length ? (deps.pulls ?? openPulls)(repoRoot, scan.remote) : null;
    const pullOf = (name: string) => {
      const pr = pulls?.get(name);
      return pr ? { ...pr, title: stripHomePaths(scrub(pr.title)).slice(0, MAX_SUBJECT_CHARS) } : null;
    };
    touch();

    try {
      const res = await deps.api.repoSync({
        placement,
        remote: scan.remote,
        shippingBranch: stripHomePaths(scrub(scan.shippingBranch)),
        localOnly: scan.localOnly,
        unpushed: scan.unpushed,
        branches: capBranches(scan.branches.map((b) => ({
          ...b, name: stripHomePaths(scrub(b.name)), subject: b.subject === null ? null : stripHomePaths(scrub(b.subject)).slice(0, MAX_SUBJECT_CHARS),
          ...(pulls ? { pr: pullOf(b.name) } : {}),
        }))),
        days,
        fetchedAt,
      });
      return res;
    } catch (e) {
      log(`repoSync ${repoRoot} failed: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    } finally {
      // Even a failed post is throttled, so a rejecting repo does not repeat the fetch and summaries on every Stop.
      writeTimes(repoRoot, { syncedAt: now.toISOString(), fetchedAt });
    }
  });
}
