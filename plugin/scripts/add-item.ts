import "../src/cloud-proxy.ts";
import { ApiUnavailable, createApi } from "../src/api.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import { readText } from "../src/stdin.ts";
import { isCloudSession } from "../src/auth.ts";
import { isAcrossRunHere } from "../src/state.ts";
import { describeAddItem, parseAddItemArgs, parseAddItemJson } from "../src/add-item.ts";

// Claude runs this in the session folder to put one item on the app's roadmap now, with the item as JSON on stdin
// through a quoted heredoc, so the shell expands nothing in the text:
//   node ".../add-item.ts" <<'FWD'
//   {"title": "Set up the website", "reason": "Martin asked"}
//   FWD
// The older `--title '…' --reason '…' [--force]` still works. Prints one line; always exits 0.

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = argv.length ? parseAddItemArgs(argv) : parseAddItemJson(await readText());
  let text: string;
  if ("error" in args) {
    text = args.error;
  } else if (isCloudSession() && isAcrossRunHere()) {
    text = "Nothing was added: this run of an agent adds items only with its own add command.";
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
