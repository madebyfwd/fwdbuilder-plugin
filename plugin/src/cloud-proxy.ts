import { spawnSync } from "node:child_process";

// Imported first by every script that posts from a Claude cloud session (D-068). The person's cloud key is added by the
// environment's proxy, and Node's fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY is set when Node starts. So in a
// cloud session the script starts itself again with it set, before anything else loads. Scripts it starts inherit it,
// and so run once. Claude Code's sandbox on a person's computer (SANDBOX_RUNTIME) also sends everything through a proxy,
// so a command Claude runs there (/fwdbuilder:connect, backfill, add-item) does the same (D-073: connect failed with
// "fetch failed" in a sandboxed session). Outside both, this does nothing.
// Only when a script is what Node runs: a test that imports connect.ts inside a sandbox must not start itself again.
const env = process.env;
const proxied = env.CLAUDE_CODE_REMOTE === "true" || env.SANDBOX_RUNTIME !== undefined;
const isScript = /[\\/]scripts[\\/][^\\/]+\.ts$/.test(process.argv[1] ?? "");
if (proxied && isScript && (env.HTTPS_PROXY || env.https_proxy) && env.NODE_USE_ENV_PROXY === undefined) {
  const r = spawnSync(process.execPath, ["--disable-warning=UNDICI-EHPA", ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...env, NODE_USE_ENV_PROXY: "1" },
  });
  process.exit(r.status ?? 1);
}
