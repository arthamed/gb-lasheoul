import type { AgentRunResult } from "../affiliate/agent";
import type { ServiceDeps } from "../affiliate/service";
import { proposeOverdue } from "../affiliate/service";
import { syncBigSeller } from "../bigseller/sync";
import type { BigSellerClient } from "../bigseller/client";
import { syncKalodata, type AlertSink } from "../kalodata/sync";
import type { KalodataClient } from "../kalodata/client";
import { syncKaloboost } from "../kaloboost/sync";
import type { KaloboostClient } from "../kaloboost/client";
import type { OutreachFilters } from "../kaloboost/filters";
import type { AuditStore, CreatorStore, SkuStore } from "../domain";
import type { StateStore } from "../state";

export interface JobDeps {
  skus: SkuStore;
  creators: CreatorStore;
  audit: AuditStore;
  state: StateStore;
  bigseller: BigSellerClient;
  kalodata: KalodataClient;
  kaloboost?: KaloboostClient;
  kaloboostFilters?: OutreachFilters;
  alert: AlertSink;
  service: ServiceDeps;
  now: () => Date;
  runAgent?: () => Promise<AgentRunResult>;
}

export async function runJobs(deps: JobDeps, which: Array<"bigseller" | "kalodata" | "kaloboost" | "overdue" | "agent">) {
  const state = await deps.state.read();
  if (state.stopped) {
    return { skipped: true as const, reason: "stopped" };
  }
  const results: Record<string, unknown> = {};
  if (which.includes("bigseller")) {
    results.bigseller = await syncBigSeller({
      client: deps.bigseller,
      skus: deps.skus,
      audit: deps.audit,
      now: deps.now(),
    });
  }
  if (which.includes("kalodata")) {
    results.kalodata = await syncKalodata({
      client: deps.kalodata,
      creators: deps.creators,
      audit: deps.audit,
      state: deps.state,
      alert: deps.alert,
      now: deps.now(),
    });
  }
  if (which.includes("kaloboost")) {
    if (!deps.kaloboost || !deps.kaloboostFilters) throw new Error("kaloboost belum terpasang");
    results.kaloboost = await syncKaloboost({
      client: deps.kaloboost,
      creators: deps.creators,
      audit: deps.audit,
      state: deps.state,
      alert: deps.alert,
      filters: deps.kaloboostFilters,
      now: deps.now(),
    });
  }
  if (which.includes("overdue")) {
    results.overdue = await proposeOverdue(deps.service);
  }
  if (which.includes("agent")) {
    if (!deps.runAgent) throw new Error("agent belum terpasang");
    results.agent = await deps.runAgent();
  }
  return { skipped: false as const, results };
}
