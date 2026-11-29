import type { AuditStore, CreatorStore } from "../domain";
import { AGENT_NAME } from "../domain";
import type { StateStore } from "../state";
import type { KalodataClient } from "./client";

export interface AlertSink {
  send(text: string): Promise<void>;
}

export async function syncKalodata(input: {
  client: KalodataClient;
  creators: CreatorStore;
  audit: AuditStore;
  state: StateStore;
  alert: AlertSink;
  now: Date;
}): Promise<{ updated: number; skipped: boolean; paused: boolean; error?: string }> {
  const state = await input.state.read();
  if (state.paused.kalodata) {
    return { updated: 0, skipped: true, paused: true, error: state.paused.kalodata.reason };
  }

  const creators = await input.creators.list();
  const targets = creators
    .filter((creator) => creator.platformId)
    .map((creator) => ({ platformId: creator.platformId }));
  const result = await input.client.fetch(targets);

  if (!result.ok) {
    await input.state.pauseKalodata({
      reason: result.reason,
      detail: result.detail,
      at: input.now.toISOString(),
    });
    const text = [
      "[OpenBot] Kalodata dijeda.",
      `Alasan: ${result.reason}`,
      `Detail: ${result.detail}`,
      "Job Kalodata tidak dijalankan sampai ada /resume-rpa dari Manager/Owner atau POST /api/rpa/resume.",
    ].join("\n");
    await input.alert.send(text);
    await input.audit.create({
      requestId: `sync-kalodata-pause-${input.now.toISOString()}`,
      timestamp: input.now.toISOString(),
      agent: AGENT_NAME,
      actionText: `Kalodata dijeda: ${result.reason}`,
      actionType: "sync_job",
      status: "Error",
      logError: result.detail,
    });
    return { updated: 0, skipped: false, paused: true, error: result.detail };
  }

  if (result.skipped) {
    await input.audit.create({
      requestId: `sync-kalodata-skip-${input.now.toISOString()}`,
      timestamp: input.now.toISOString(),
      agent: AGENT_NAME,
      actionText: "Kalodata dilewati",
      actionType: "sync_job",
      status: "Tolak",
      logError: result.reason,
    });
    return { updated: 0, skipped: true, paused: false };
  }

  let updated = 0;
  for (const row of result.rows) {
    updated += await input.creators.applyKalodata(row.platformId, {
      syncedAt: input.now,
      ...(row.statusVideo ? { statusVideo: row.statusVideo } : {}),
      ...(row.linkVideo ? { linkVideo: row.linkVideo } : {}),
      ...(row.views !== undefined ? { views: row.views } : {}),
      ...(row.gmv !== undefined ? { gmv: row.gmv } : {}),
    });
  }
  await input.audit.create({
    requestId: `sync-kalodata-ok-${input.now.toISOString()}`,
    timestamp: input.now.toISOString(),
    agent: AGENT_NAME,
    actionText: `Kalodata update ${updated} creator`,
    actionType: "sync_job",
    status: "Dieksekusi",
    result: `${result.rows.length} baris dibaca`,
  });
  return { updated, skipped: false, paused: false };
}
