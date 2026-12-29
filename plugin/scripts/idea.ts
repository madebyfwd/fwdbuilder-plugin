import "../src/cloud-proxy.ts";
import { ApiError, ApiUnavailable, createApi } from "../src/api.ts";
import { describeIdea, runIdeaCheck } from "../src/idea-check.ts";
import { cleanLine } from "../src/start-item.ts";
import { readText } from "../src/stdin.ts";

// Claude runs this when the person throws in an idea for any of their apps (D-101), with the line on stdin through <<'FWD'.
// It is saved first, then Haiku on this Mac finds its app. Prints one line; always exits 0.
async function main(): Promise<void> {
  const text = cleanLine(await readText(), 500);
  let say: string;
  if (!text) say = "Use: idea.ts <<'FWD' then the idea in one line, then FWD";
  else {
    try {
      const api = createApi(undefined, { honorBackoff: false });
      const { id } = await api.addIdea(text);
      say = describeIdea(await runIdeaCheck(api), id);
    } catch (e) {
      say = e instanceof ApiUnavailable ? `Nothing was saved. ${e.message}`
        : e instanceof ApiError && (e.status === 404 || e.status === 405) ? "Nothing was saved: this fwdbuilder can't take ideas yet."
        : e instanceof ApiError && e.status === 409 ? "Nothing was saved: 50 ideas already wait for a place. Tell the person."
        : "Nothing was saved: fwdbuilder didn't answer. Try again in a moment.";
    }
  }
  process.stdout.write(`${say}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
