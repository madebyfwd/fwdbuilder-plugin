import "../src/cloud-proxy.ts";
import { ApiError, ApiUnavailable, createApi } from "../src/api.ts";
import { describeWho, parseWhoArgs } from "../src/who.ts";

// Claude runs this to find which of the person's other open sessions works on something (D-102). Always exits 0.
async function main(): Promise<void> {
  const args = parseWhoArgs(process.argv.slice(2));
  let text: string;
  if ("error" in args) text = args.error;
  else {
    try {
      text = describeWho(await createApi(undefined, { honorBackoff: false }).who(args), args.words);
    } catch (e) {
      text = e instanceof ApiUnavailable ? `Couldn't look. ${e.message}`
        : e instanceof ApiError && (e.status === 404 || e.status === 405) ? "This fwdbuilder can't say who works on what yet."
        : "fwdbuilder didn't answer. Try again in a moment.";
    }
  }
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
