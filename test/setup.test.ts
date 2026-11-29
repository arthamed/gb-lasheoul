import { describe, expect, it } from "vitest";
import { catalogProblems, skuSeed, type SkuSeed } from "../src/catalog";
import { MemoryBase } from "../src/lark/base";
import { tables } from "../src/lark/schema";
import { CatalogIncomplete, setupLarkBase } from "../src/lark/setup";
import { createLarkStores } from "../src/lark/store";

function completeCatalog(): SkuSeed[] {
  return Array.from({ length: 28 }, (_, index) => ({
    sku: `LS-${String(index + 1).padStart(2, "0")}`,
    namaVarian: `Varian ${index + 1}`,
    level: index < 2 ? "Hero" : "Second",
    hpp: 8000 + index,
    batasStok95: 20 + index,
    leadTimeHari: 7,
    catatan: "uji",
  }));
}

describe("Lark setup", () => {
  it("refuses the placeholder catalog", () => {
    const problems = catalogProblems(skuSeed);
    expect(problems.some((line) => line.includes("28"))).toBe(true);
    expect(problems.some((line) => line.includes("UNSET-DOLL-FACE"))).toBe(true);
  });

  it("is idempotent and fills missing fields without duplicating rows", async () => {
    const client = new MemoryBase();
    const seeds = completeCatalog();
    await expect(setupLarkBase({ client, seeds: skuSeed })).rejects.toBeInstanceOf(CatalogIncomplete);

    const first = await setupLarkBase({ client, seeds });
    expect(first.tablesCreated).toEqual(tables.map((table) => table.name));
    expect(first.seedsCreated).toHaveLength(28);

    const second = await setupLarkBase({ client, seeds, knownTableIds: first.tableIds });
    expect(second.tablesCreated).toEqual([]);
    expect(second.fieldsCreated).toEqual([]);
    expect(second.seedsSkipped).toHaveLength(28);
    expect(await client.listRecords(first.tableIds.sku)).toHaveLength(28);
  });

  it("adds fields onto a table that already exists", async () => {
    const client = new MemoryBase();
    const sku = tables.find((table) => table.key === "sku");
    if (!sku) throw new Error("schema sku hilang");
    await client.createTable(sku.name, [sku.fields[0]!]);
    const report = await setupLarkBase({ client, seeds: completeCatalog() });
    expect(report.tablesCreated).not.toContain(sku.name);
    expect(report.fieldsCreated.length).toBe(sku.fields.length - 1);
  });

  it("maps BigSeller writes onto the SKU table without wiping level", async () => {
    const client = new MemoryBase();
    const report = await setupLarkBase({ client, seeds: completeCatalog() });
    const stores = createLarkStores(client, report.tableIds);
    const synced = new Date("2026-11-29T01:00:00.000Z");
    expect(await stores.skus.upsertSync({ sku: "LS-01", stokReady: 3, syncedAt: synced, das: 1.5 })).toBe("updated");
    const hero = await stores.skus.getBySku("LS-01");
    expect(hero?.level).toBe("Hero");
    expect(hero?.stokReady).toBe(3);
    expect(hero?.das).toBe(1.5);
    expect(hero?.hpp).toBe(8000);

    expect(await stores.skus.upsertSync({ sku: "NEW-SKU", stokReady: 0, syncedAt: synced })).toBe("created");
    const created = await stores.skus.getBySku("NEW-SKU");
    expect(created?.stokReady).toBe(0);
    expect(created?.level).toBe("Second");
    expect(created?.das).toBeNull();
  });
});
