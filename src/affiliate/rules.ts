import type { CreatorRow, SkuRow } from "../domain";
import { calendarDaysAfter, formatJakartaDate } from "../time";

export type Treatment = "Stop" | "Scale" | "Monitor";

export interface StopScaleInput {
  gmv: number;
  sampleCost: number;
  sampleReceivedAt: Date;
  asOf: Date;
}

export interface StopScaleResult {
  ratio: number | null;
  treatment: Treatment | "Belum";
  reason: string;
  windowDays: number;
}

const WINDOW_DAYS = 14;

/**
 * ratio = GMV creator / biaya sampel, dihitung setelah 14 hari kalender
 * sejak sampel diterima (Asia/Jakarta). <1 Stop, >3 Scale, selain itu Monitor.
 * Rasio 1 dan 3 masuk Monitor. Aritmatika ini tidak boleh diserahkan ke LLM.
 */
export function evaluateStopScale(input: StopScaleInput): StopScaleResult {
  const age = calendarDaysAfter(input.sampleReceivedAt, input.asOf);
  if (!Number.isFinite(input.gmv) || input.gmv < 0) {
    return { ratio: null, treatment: "Belum", reason: "GMV tidak valid", windowDays: age };
  }
  if (!Number.isFinite(input.sampleCost) || input.sampleCost <= 0) {
    return { ratio: null, treatment: "Belum", reason: "biaya sampel kosong atau nol", windowDays: age };
  }
  const ratio = input.gmv / input.sampleCost;
  if (age < WINDOW_DAYS) {
    return {
      ratio,
      treatment: "Belum",
      reason: `jendela ${WINDOW_DAYS} hari belum selesai (umur ${age} hari)`,
      windowDays: age,
    };
  }
  if (ratio < 1) {
    return { ratio, treatment: "Stop", reason: "rasio di bawah 1x", windowDays: age };
  }
  if (ratio > 3) {
    return { ratio, treatment: "Scale", reason: "rasio di atas 3x", windowDays: age };
  }
  return { ratio, treatment: "Monitor", reason: "rasio di antara 1x dan 3x", windowDays: age };
}

export type OverdueSlot = "h3" | "h7";

export function classifyOverdue(input: {
  sampleReceivedAt: Date | null;
  videoPosted: boolean;
  asOf: Date;
  followupH3: string;
  followupH7: string;
}): OverdueSlot | null {
  if (!input.sampleReceivedAt || input.videoPosted) return null;
  const age = calendarDaysAfter(input.sampleReceivedAt, input.asOf);
  if (age >= 7 && input.followupH7 !== "Terkirim" && input.followupH7 !== "Menunggu Approve" && input.followupH7 !== "Ditolak") {
    return "h7";
  }
  if (age >= 3 && input.followupH3 !== "Terkirim" && input.followupH3 !== "Menunggu Approve" && input.followupH3 !== "Ditolak") {
    return "h3";
  }
  return null;
}

export function videoPosted(creator: Pick<CreatorRow, "statusVideo" | "linkVideo">): boolean {
  return creator.statusVideo === "Tayang" || creator.linkVideo.trim() !== "";
}

export interface StockWarning {
  sku: string;
  namaVarian: string;
  stokReady: number | null;
  batasStok95: number | null;
  reason: string;
}

export function stockWarningFor(sku: SkuRow | null): StockWarning | null {
  if (!sku) return null;
  if (sku.level !== "Hero") return null;
  if (sku.batasStok95 == null) {
    return {
      sku: sku.sku,
      namaVarian: sku.namaVarian,
      stokReady: sku.stokReady,
      batasStok95: null,
      reason: "Batas Stok 95 belum diisi",
    };
  }
  if (sku.stokReady == null || sku.stokReady < sku.batasStok95) {
    return {
      sku: sku.sku,
      namaVarian: sku.namaVarian,
      stokReady: sku.stokReady,
      batasStok95: sku.batasStok95,
      reason: "stok Hero di bawah Batas Stok 95",
    };
  }
  return null;
}

export function criticalSkus(rows: SkuRow[]): StockWarning[] {
  return rows.flatMap((row) => {
    const warning = stockWarningFor(row);
    return warning ? [warning] : [];
  });
}

export function followupDraft(creator: CreatorRow, slot: OverdueSlot): string {
  const when = creator.tglTerima ? formatJakartaDate(new Date(creator.tglTerima)) : "tanggal diterima";
  const sku = creator.skuSampel || "sampel LASHEOUL";
  if (slot === "h3") {
    return `Halo ${creator.nama}, sampel ${sku} LASHEOUL sudah diterima pada ${when}. Kalau videonya sudah tayang, boleh kirim linknya ke kami? Terima kasih.`;
  }
  return `Halo ${creator.nama}, sudah 7 hari sejak sampel ${sku} LASHEOUL diterima pada ${when} dan videonya belum tayang di catatan kami. Mohon kabari progresnya, atau beri tahu jika ada kendala. Terima kasih.`;
}

export function overdueCreators(creators: CreatorRow[], asOf: Date) {
  return creators.flatMap((creator) => {
    const slot = classifyOverdue({
      sampleReceivedAt: creator.tglTerima ? new Date(creator.tglTerima) : null,
      videoPosted: videoPosted(creator),
      asOf,
      followupH3: creator.followupH3,
      followupH7: creator.followupH7,
    });
    if (!slot) return [];
    return [{ creator, slot, draft: followupDraft(creator, slot) }];
  });
}
