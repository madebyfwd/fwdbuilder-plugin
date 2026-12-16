import "../src/cloud-proxy.ts";
import { createApi } from "../src/api.ts";
import { runDayPlan } from "../src/day-plan.ts";
import { log } from "../src/state.ts";

// Background job started by the SessionStart hook: writes today's plan when fwdbuilder says it is due (D-062). Always exits 0.
runDayPlan(createApi())
  .catch((e) => log(`day plan job: ${e instanceof Error ? e.message : String(e)}`))
  .finally(() => process.exit(0));
