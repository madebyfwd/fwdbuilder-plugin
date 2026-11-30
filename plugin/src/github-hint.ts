import { execFileSync } from "node:child_process";
import type { FwdApi } from "./api.ts";
import { log, readGithubHintDay, writeGithubHintDay } from "./state.ts";

/** Runs `gh api user --jq .login` with a 3 s timeout; null when gh is missing, signed out or slow. */
export function ghLogin(): string | null {
  try {
    const out = execFileSync("gh", ["api", "user", "--jq", ".login"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    return /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Sends the person's GitHub login to fwdbuilder at most once a day. Any failure is logged and swallowed. */
export async function sendGithubHint(api: Pick<FwdApi, "githubHint">, opts: { login?: () => string | null; now?: Date } = {}): Promise<void> {
  try {
    const today = dayOf(opts.now ?? new Date());
    if (readGithubHintDay() === today) return;
    const login = (opts.login ?? ghLogin)();
    if (!login) return;
    await api.githubHint(login);
    writeGithubHintDay(today);
  } catch (e) {
    log(`github hint failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
