import "../src/cloud-proxy.ts";
import { ApiError, ApiUnavailable, createApi } from "../src/api.ts";
import { claimsUnknown, describeClaim, parseClaimArgs } from "../src/claim.ts";
import { isCloudSession } from "../src/auth.ts";
import { isAcrossRunHere, readLastStatus, writeLastStatus } from "../src/state.ts";
import { gitPlacement } from "../src/claude-code/git.ts";

// Claude runs this in the session folder to take a roadmap item (D-079): `next` for the app's next free one, `take-over`
// when the person said to take one over. Prints one line; always exits 0.
async function main(): Promise<void> {
  const args = parseClaimArgs(process.argv.slice(2));
  let text: string;
  if ("error" in args) text = args.error;
  else if (isCloudSession() && isAcrossRunHere()) text = "Nothing was taken: this run of an agent takes no roadmap item.";
  else {
    try {
      const r = await createApi(undefined, { honorBackoff: false }).claim({ placement: gitPlacement(process.cwd(), 3000), ...args });
      const last = r.claimed ? readLastStatus(args.externalId) : null;
      if (last) writeLastStatus(args.externalId, { ...last, holding: true, heard: undefined, item: undefined, untold: undefined });
      text = describeClaim(r);
    } catch (e) {
      text = e instanceof ApiUnavailable ? `Nothing was taken. ${e.message}`
        : e instanceof ApiError && (e.status === 404 || e.status === 405) ? claimsUnknown
        : "fwdbuilder didn't answer, so nothing was taken. Try again in a moment.";
    }
  }
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

main().catch(() => process.exit(0));
