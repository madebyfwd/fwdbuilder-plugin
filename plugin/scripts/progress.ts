import "../src/cloud-proxy.ts";
import { ApiError, ApiUnavailable, createApi } from "../src/api.ts";
import { describeProgress, NEEDS_TEXT, parseProgressArgs } from "../src/progress.ts";
import { readText } from "../src/stdin.ts";

// Claude runs this as its roadmap item moves (D-099): built, live, seen working, or what comes next. Prints one line; always exits 0.
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = parseProgressArgs(argv, NEEDS_TEXT.includes(argv[0]) ? await readText() : "");
  let text: string;
  if ("error" in args) text = args.error;
  else {
    try {
      text = describeProgress(await createApi(undefined, { honorBackoff: false }).progress(args), args.what);
    } catch (e) {
      text = e instanceof ApiUnavailable ? `Nothing was noted. ${e.message}`
        : e instanceof ApiError && (e.status === 404 || e.status === 405) ? "Nothing was noted: this fwdbuilder can't follow items yet."
        : "Nothing was noted: fwdbuilder didn't answer. Try again in a moment.";
    }
  }
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
