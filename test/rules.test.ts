import { describe, expect, it } from "vitest";
import { classifyOverdue, criticalSkus, evaluateStopScale, stockWarningFor } from "../src/affiliate/rules";
import type { SkuRow } from "../src/domain";

const asOf = new Date("2026-11-29T04:00:00.000Z");
const received = new Date("2026-11-15T02:00:00.000Z");

function sku(partial: Partial<SkuRow> & Pick<SkuRow, "sku" | "level">): SkuRow {
  return {
    recordId: partial.sku,
    namaVarian: partial.sku,
    hpp: 1000,
    stokReady: 10,
    das: 1,
    das14: 1,
    das30: 1,
    leadTimeHari: 7,
    batasStok95: 10,
    statusPo: "Tidak Ada",
    catatan: "",
    ...partial,
  };
}

describe("evaluateStopScale", () => {
  it("stops below 1x, monitors 1x and 3x, scales above 3x", () => {
    const base = { sampleCost: 10_000, sampleReceivedAt: received, asOf };
    expect(evaluateStopScale({ ...base, gmv: 9_999 }).treatment).toBe("Stop");
    expect(evaluateStopScale({ ...base, gmv: 10_000 }).treatment).toBe("Monitor");
    expect(evaluateStopScale({ ...base, gmv: 30_000 }).treatment).toBe("Monitor");
    expect(evaluateStopScale({ ...base, gmv: 30_001 }).treatment).toBe("Scale");
    expect(evaluateStopScale({ ...base, gmv: 40_000 }).ratio).toBe(4);
  });

  it("does not decide before 14 Jakarta calendar days", () => {
    const early = evaluateStopScale({
      gmv: 100_000,
      sampleCost: 10_000,
      sampleReceivedAt: new Date("2026-11-16T02:00:00.000Z"),
      asOf,
    });
    expect(early.treatment).toBe("Belum");
    expect(early.ratio).toBe(10);
    expect(early.windowDays).toBe(13);
  });

  it("refuses to divide by a missing sample cost", () => {
    const result = evaluateStopScale({ gmv: 10, sampleCost: 0, sampleReceivedAt: received, asOf });
    expect(result.treatment).toBe("Belum");
    expect(result.ratio).toBeNull();
  });
});

describe("overdue and stock", () => {
  it("flags H+3, prefers H+7, and ignores posted videos", () => {
    const receivedAt = new Date("2026-11-26T02:00:00.000Z");
    expect(
      classifyOverdue({
        sampleReceivedAt: receivedAt,
        videoPosted: false,
        asOf,
        followupH3: "Belum",
        followupH7: "Belum",
      }),
    ).toBe("h3");
    expect(
      classifyOverdue({
        sampleReceivedAt: new Date("2026-11-22T02:00:00.000Z"),
        videoPosted: false,
        asOf,
        followupH3: "Belum",
        followupH7: "Belum",
      }),
    ).toBe("h7");
    expect(
      classifyOverdue({
        sampleReceivedAt: new Date("2026-11-22T02:00:00.000Z"),
        videoPosted: true,
        asOf,
        followupH3: "Belum",
        followupH7: "Belum",
      }),
    ).toBeNull();
    expect(
      classifyOverdue({
        sampleReceivedAt: receivedAt,
        videoPosted: false,
        asOf,
        followupH3: "Terkirim",
        followupH7: "Belum",
      }),
    ).toBeNull();
  });

  it("warns only when a Hero SKU is below its 95% threshold", () => {
    const low = sku({ sku: "DOLL", level: "Hero", stokReady: 9, batasStok95: 10 });
    const exact = sku({ sku: "BABY", level: "Hero", stokReady: 10, batasStok95: 10 });
    const second = sku({ sku: "PEACHY", level: "Second", stokReady: 0, batasStok95: 10 });
    const unset = sku({ sku: "DAY", level: "Hero", stokReady: 1, batasStok95: null });
    expect(stockWarningFor(low)?.reason).toMatch(/bawah/);
    expect(stockWarningFor(exact)).toBeNull();
    expect(stockWarningFor(second)).toBeNull();
    expect(criticalSkus([low, exact, second, unset]).map((row) => row.sku)).toEqual(["DOLL", "DAY"]);
  });
});
