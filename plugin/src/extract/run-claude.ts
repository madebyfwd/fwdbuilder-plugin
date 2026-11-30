import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { ClaudeRunner } from "../adapter.ts";
import { MODEL } from "./prompt.ts";

const TIMEOUT_MS = 180_000;

type HeadlessResult = { subtype?: string; is_error?: boolean; result?: string; structured_output?: unknown };

/**
 * The headless claude command line. `tools` are the only built-in tools the call can use (none by default, "")
 * and are pre-approved with --allowedTools; no MCP server is loaded (--strict-mcp-config without --mcp-config).
 */
export function claudeArgs(schema: object, tools: string[] = []): string[] {
  const list = tools.join(",");
  return [
    "-p", "--model", MODEL, "--no-session-persistence", "--tools", list,
    ...(tools.length ? ["--allowedTools", list] : []),
    "--strict-mcp-config", "--output-format", "json", "--json-schema", JSON.stringify(schema),
  ];
}

/** One headless Haiku call on the person's own login. No tools unless asked, no saved session, prompt on stdin. */
export const runClaude: ClaudeRunner = (prompt, schema, opts = {}) =>
  new Promise((resolve, reject) => {
    const args = claudeArgs(schema, opts.tools);
    const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
    const child = spawn("claude", args, {
      cwd: tmpdir(),
      env: { ...process.env, FWDBUILDER_EXTRACTING: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    // Collect raw bytes and decode once, so a character split across chunks stays intact.
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    // If claude exits before reading the whole prompt, writing it fails with EPIPE. Keep the
    // error and let "close" reject with the exit code and stderr, which say why.
    let stdinError: Error | null = null;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`claude timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    child.stdin.on("error", (e: Error) => (stdinError = e));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code !== 0) return reject(new Error(`claude exited with code ${code}: ${(stderr || stdout).slice(0, 200)}`));
      if (stdinError) return reject(new Error(`could not send the prompt to claude: ${stdinError.message}`));
      let res: HeadlessResult;
      try {
        res = JSON.parse(stdout) as HeadlessResult;
      } catch {
        return reject(new Error(`claude returned non-JSON output: ${stdout.slice(0, 200)}`));
      }
      const detail = `${res.subtype ?? "unknown"}: ${String(res.result ?? "").slice(0, 200)}`;
      if (res.is_error) return reject(new Error(`claude returned an error (${detail})`));
      if (res.structured_output == null) return reject(new Error(`claude returned no structured_output (${detail})`));
      resolve(res.structured_output);
    });
    child.stdin.end(prompt);
  });
