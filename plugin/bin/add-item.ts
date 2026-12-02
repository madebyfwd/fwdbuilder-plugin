import { ApiUnavailable, createApi } from "../src/api.ts";
import { gitPlacement } from "../src/claude-code/git.ts";
import { describeAddItem, parseAddItemArgs } from "../src/add-item.ts";

// Claude runs this in the session folder to put one item on the app's roadmap now:
// `node ".../add-item.ts" --title "Set up the website" --reason "Martin asked" [--force]`. Prints one line; always exits 0.

async function main(): Promise<void> {
  const args = parseAddItemArgs(process.argv.slice(2));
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
