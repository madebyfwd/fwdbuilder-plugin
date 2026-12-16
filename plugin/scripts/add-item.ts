import "../src/cloud-proxy.ts";
import { ApiUnavailable, createApi } from "../src/api.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import { describeAddItem, parseAddItemArgs, parseAddItemJson } from "../src/add-item.ts";

// Claude runs this in the session folder to put one item on the app's roadmap now, with the item as JSON on stdin
// through a quoted heredoc, so the shell expands nothing in the text:
//   node ".../add-item.ts" <<'FWD'
//   {"title": "Set up the website", "reason": "Martin asked"}
//   FWD
// The older `--title '…' --reason '…' [--force]` still works. Prints one line; always exits 0.

/** All of stdin, or "" when it's a terminal or nothing arrives within a few seconds. */
function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let text = "";
    const done = () => { clearTimeout(timer); resolve(text); };
    const timer = setTimeout(done, 3000);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c: string) => { if (text.length < 64 * 1024) text += c; });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = argv.length ? parseAddItemArgs(argv) : parseAddItemJson(await readStdin());
  let text: string;
  if ("error" in args) {
    text = args.error;
  } else {
    try {
      const r = await createApi(undefined, { honorBackoff: false }).addItem({ placement: gitPlacement(process.cwd(), 3000), ...args });
      text = describeAddItem(r);
    } catch (e) {
      text = e instanceof ApiUnavailable ? `Nothing was added. ${e.message}` : "fwdbuilder didn't answer, so nothing was added. Try again in a moment.";
    }
  }
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
