import type { AuditStore, SkuStore } from "../domain";
import { AGENT_NAME } from "../domain";
import { BigSellerNotConfiguredError, computeDailyAverage, type BigSellerClient } from "./client";

export interface BigSellerSyncResult {
  stockUpdated: number;
  dasUpdated: number;
  skipped: boolean;
  error?: string;
}

export async function syncBigSeller(input: {
  client: BigSellerClient;
  skus: SkuStore;
  audit: AuditStore;
  now: Date;
}): Promise<BigSellerSyncResult> {
  let inventory;
  try {
    inventory = await input.client.getInventory();
  } catch (error) {
    const message = error instanceof Error ? error.message : "gagal tarik stok";
    const skipped = error instanceof BigSellerNotConfiguredError;
    await input.audit.create({
      requestId: `sync-bigseller-${input.now.toISOString()}`,
      timestamp: input.now.toISOString(),
      agent: AGENT_NAME,
      actionText: skipped ? "BigSeller dilewati (belum dikonfigurasi)" : "BigSeller gagal tarik stok",
      actionType: "sync_job",
      status: skipped ? "Tolak" : "Error",
      logError: message,
    });
    return { stockUpdated: 0, dasUpdated: 0, skipped, error: message };
  }

  let averages = new Map<string, { das7: number; das14: number; das30: number }>();
  let salesError: string | undefined;
  try {
    const lines = await input.client.getSalesLines({
      from: new Date(input.now.getTime() - 30 * 86_400_000),
      to: input.now,
    });
    averages = computeDailyAverage(lines, input.now);
  } catch (error) {
    salesError = error instanceof Error ? error.message : "gagal tarik penjualan";
  }

  let stockUpdated = 0;
  let dasUpdated = 0;
  for (const row of inventory) {
    const average = averages.get(row.sku);
    const outcome = await input.skus.upsertSync({
      sku: row.sku,
      stokReady: row.ready,
      syncedAt: input.now,
      ...(average ? { das: average.das7, das14: average.das14, das30: average.das30 } : {}),
    });
    if (outcome === "created" || outcome === "updated") stockUpdated += 1;
    if (average) dasUpdated += 1;
  }

  await input.audit.create({
    requestId: `sync-bigseller-ok-${input.now.toISOString()}`,
    timestamp: input.now.toISOString(),
    agent: AGENT_NAME,
    actionText: `BigSeller stok ${stockUpdated}, DAS ${dasUpdated}`,
    actionType: "sync_job",
    status: salesError ? "Error" : "Dieksekusi",
    logError: salesError ?? "",
    result: salesError
      ? "Stok ditulis. DAS tidak diubah karena tarikan penjualan gagal atau kosong."
      : "Stok dan DAS SKU yang muncul di penjualan ditulis. SKU tanpa baris penjualan tidak di-nol-kan.",
  });

  return { stockUpdated, dasUpdated, skipped: false, error: salesError };
}
