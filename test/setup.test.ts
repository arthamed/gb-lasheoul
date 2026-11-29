import { describe, expect, it } from "vitest";
import { catalogProblems, skuSeed, type SkuSeed } from "../src/catalog";
import { MemoryBase } from "../src/lark/base";
import { tables } from "../src/lark/schema";
import { CatalogIncomplete, setupLarkBase } from "../src/lark/setup";
import { createLarkStores } from "../src/lark/store";

describe("Lark setup", () => {
  it("loads the 37-SKU BigSeller catalog with two heroes", () => {
    expect(catalogProblems(skuSeed)).toEqual([]);
    expect(skuSeed).toHaveLength(37);
    expect(
      skuSeed
        .filter((row) => row.level === "Hero")
        .map((row) => row.sku)
        .sort(),
    ).toEqual(["LSL-5", "LSL-8"]);
    expect(skuSeed.find((row) => row.sku === "LSL-8")).toMatchObject({
      level: "Hero",
      tipe: "single",
      hpp: 12758.05,
      stokReady: 386,
      batasStok95: 367,
    });
    expect(skuSeed.find((row) => row.sku === "LSL-5")?.batasStok95).toBe(185);
    expect(skuSeed.filter((row) => row.level === "Second" && row.batasStok95 != null)).toHaveLength(0);
    expect(skuSeed.filter((row) => row.tipe === "bundle")).toHaveLength(26);
    expect(skuSeed.filter((row) => row.tipe === "accessory").map((row) => row.sku).sort()).toEqual(["Alas-1", "PS-1"]);
  });

  it("refuses a catalog that is not the hero pair", async () => {
    const client = new MemoryBase();
    const broken: SkuSeed[] = [{ ...skuSeed[0]!, level: "Hero", batasStok95: null }];
    await expect(setupLarkBase({ client, seeds: broken })).rejects.toBeInstanceOf(CatalogIncomplete);
  });

  it("is idempotent and fills missing fields without duplicating rows", async () => {
    const client = new MemoryBase();
    const first = await setupLarkBase({ client, seeds: skuSeed });
    expect(first.tablesCreated).toEqual(tables.map((table) => table.name));
    expect(first.seedsCreated).toHaveLength(37);

    const second = await setupLarkBase({ client, seeds: skuSeed, knownTableIds: first.tableIds });
    expect(second.tablesCreated).toEqual([]);
    expect(second.fieldsCreated).toEqual([]);
    expect(second.seedsSkipped).toHaveLength(37);
    expect(await client.listRecords(first.tableIds.sku)).toHaveLength(37);
  });

  it("adds fields onto a table that already exists", async () => {
    const client = new MemoryBase();
    const sku = tables.find((table) => table.key === "sku");
    if (!sku) throw new Error("schema sku hilang");
    await client.createTable(sku.name, [sku.fields[0]!]);
    const report = await setupLarkBase({ client, seeds: skuSeed });
    expect(report.tablesCreated).not.toContain(sku.name);
    expect(report.fieldsCreated.length).toBe(sku.fields.length - 1);
  });

  it("maps BigSeller writes onto the SKU table without wiping level or HPP", async () => {
    const client = new MemoryBase();
    const report = await setupLarkBase({ client, seeds: skuSeed });
    const stores = createLarkStores(client, report.tableIds);
    const synced = new Date("2026-11-29T01:00:00.000Z");
    expect(await stores.skus.upsertSync({ sku: "LSL-8", stokReady: 3, syncedAt: synced, das: 1.5 })).toBe("updated");
    const hero = await stores.skus.getBySku("LSL-8");
    expect(hero?.level).toBe("Hero");
    expect(hero?.stokReady).toBe(3);
    expect(hero?.das).toBe(1.5);
    expect(hero?.hpp).toBe(12758.05);
    expect(hero?.batasStok95).toBe(367);

    expect(await stores.skus.upsertSync({ sku: "NEW-SKU", stokReady: 0, syncedAt: synced })).toBe("created");
    const created = await stores.skus.getBySku("NEW-SKU");
    expect(created?.stokReady).toBe(0);
    expect(created?.level).toBe("Second");
    expect(created?.das).toBeNull();
  });
});
