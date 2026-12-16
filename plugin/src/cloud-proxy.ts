import { spawnSync } from "node:child_process";

// Imported first by every script that posts from a Claude cloud session (D-068). The person's cloud key is added by the
// environment's proxy, and Node's fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY is set when Node starts. So in a
// cloud session the script starts itself again with it set, before anything else loads. Scripts it starts inherit it,
// and so run once. On a person's own computer this does nothing.
const env = process.env;
if (env.CLAUDE_CODE_REMOTE === "true" && (env.HTTPS_PROXY || env.https_proxy) && env.NODE_USE_ENV_PROXY === undefined) {
  const r = spawnSync(process.execPath, ["--disable-warning=UNDICI-EHPA", ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...env, NODE_USE_ENV_PROXY: "1" },
  });
  process.exit(r.status ?? 1);
}
