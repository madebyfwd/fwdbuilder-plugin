import { readFileSync } from "node:fs";

let cached: string | undefined;


/** The plugin's own version, read once from plugin.json; "unknown" if that file can't be read. */
export function pluginVersion(): string {
  if (cached === undefined) {
    try {
      const manifest = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8"));
      cached = typeof manifest.version === "string" ? manifest.version : "unknown";
    } catch {
      cached = "unknown";
    }
  }
  return cached ?? "unknown";
}
