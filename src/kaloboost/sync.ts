import { AGENT_NAME, type AuditStore, type CreatorStore } from "../domain";
import type { AlertSink } from "../kalodata/sync";
import type { StateStore } from "../state";
import type { KaloboostClient } from "./client";
import { passesFilters, planProspects, replyStatus, tierFromFollowers, type OutreachFilters } from "./filters";

export async function syncKaloboost(input: {
  client: KaloboostClient;
  creators: CreatorStore;
  audit: AuditStore;
  state: StateStore;
  alert: AlertSink;
  filters: OutreachFilters;
  now: Date;
}): Promise<{ created: number; skipped: number; replies: number; paused: boolean; skippedJob: boolean }> {
  const state = await input.state.read();
  if (state.paused.kaloboost) {
    return { created: 0, skipped: 0, replies: 0, paused: true, skippedJob: true };
  }

  const found = await input.client.search();
  if (!found.ok) {
    await pause(input, found.reason, found.detail);
    return { created: 0, skipped: 0, replies: 0, paused: true, skippedJob: false };
  }

  let created = 0;
  let skipped = 0;
  if (!found.skipped) {
    const existing = await input.creators.list();
    const filtered = found.value.filter((candidate) => passesFilters(candidate, input.filters));
    const plan = planProspects(
      existing.map((creator) => creator.platformId),
      filtered,
    );
    skipped = plan.skipped.length;
    for (const candidate of plan.create) {
      const outcome = await input.creators.insertProspect({
        nama: candidate.nama,
        platformId: candidate.platformId,
        gmv: candidate.gmv,
        tier: tierFromFollowers(candidate.followers),
      });
      if (outcome === "created") created += 1;
      else skipped += 1;
    }
  }

  const sent = (await input.creators.list()).filter((creator) => creator.statusReachout === "Dikirim" && creator.platformId);
  const replies = await input.client.pollReplies(sent.map((creator) => creator.platformId));
  if (!replies.ok) {
    await pause(input, replies.reason, replies.detail);
    return { created, skipped, replies: 0, paused: true, skippedJob: false };
  }
  let updated = 0;
  if (!replies.skipped) {
    const byHandle = new Map((await input.creators.list()).map((creator) => [creator.platformId, creator]));
    for (const reply of replies.value) {
      const current = byHandle.get(reply.platformId);
      if (!current) continue;
      const next = replyStatus(current.statusReachout, reply.signal);
      if (!next) continue;
      if (await input.creators.applyReply(reply.platformId, next)) updated += 1;
    }
  }

  await input.audit.create({
    requestId: `sync-kaloboost-${input.now.toISOString()}`,
    timestamp: input.now.toISOString(),
    agent: AGENT_NAME,
    actionText: found.skipped ? "Kaloboost dilewati" : `Kaloboost prospek ${created}, balasan ${updated}`,
    actionType: "sync_job",
    status: found.skipped ? "Tolak" : "Dieksekusi",
    logError: found.skipped ? found.reason : "",
    result: `dilewati ${skipped}`,
  });
  return { created, skipped, replies: updated, paused: false, skippedJob: found.skipped };
}

async function pause(
  input: { state: StateStore; alert: AlertSink; audit: AuditStore; now: Date },
  reason: string,
  detail: string,
): Promise<void> {
  await input.state.pauseKaloboost({ reason, detail, at: input.now.toISOString() });
  const text = [
    "[OpenBot] Kaloboost dijeda.",
    `Alasan: ${reason}`,
    `Detail: ${detail}`,
    "Job Kaloboost tidak dijalankan sampai /resume-rpa atau POST /api/rpa/resume.",
  ].join("\n");
  await input.alert.send(text);
  await input.audit.create({
    requestId: `sync-kaloboost-pause-${input.now.toISOString()}`,
    timestamp: input.now.toISOString(),
    agent: AGENT_NAME,
    actionText: `Kaloboost dijeda: ${reason}`,
    actionType: "sync_job",
    status: "Error",
    logError: detail,
  });
}
