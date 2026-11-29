import { catalogProblems, type SkuSeed } from "../catalog";
import type { LarkBaseClient } from "./base";
import { tables, type TableSpec } from "./schema";

export interface SetupReport {
  tablesCreated: string[];
  tablesExisting: string[];
  fieldsCreated: { table: string; field: string }[];
  seedsCreated: string[];
  seedsSkipped: string[];
  tableIds: Record<TableSpec["key"], string>;
}

export class CatalogIncomplete extends Error {
  constructor(problems: string[]) {
    super(problems.join("\n"));
    this.name = "CatalogIncomplete";
  }
}

export async function setupLarkBase(input: {
  client: LarkBaseClient;
  seeds: SkuSeed[];
  allowIncompleteCatalog?: boolean;
  knownTableIds?: Partial<Record<TableSpec["key"], string>>;
}): Promise<SetupReport> {
  const problems = catalogProblems(input.seeds);
  if (problems.length > 0 && !input.allowIncompleteCatalog) {
    throw new CatalogIncomplete(problems);
  }

  const existing = await input.client.listTables();
  const report: SetupReport = {
    tablesCreated: [],
    tablesExisting: [],
    fieldsCreated: [],
    seedsCreated: [],
    seedsSkipped: [],
    tableIds: { sku: "", affiliate: "", rating: "", audit: "" },
  };

  for (const spec of tables) {
    const preset = input.knownTableIds?.[spec.key];
    const found = existing.find((table) => table.id === preset || table.name === spec.name);
    let tableId = found?.id ?? "";
    if (!tableId) {
      const created = await input.client.createTable(spec.name, spec.fields);
      tableId = created.id;
      report.tablesCreated.push(spec.name);
    } else {
      report.tablesExisting.push(spec.name);
      const fields = await input.client.listFields(tableId);
      const names = new Set(fields.map((field) => field.name));
      for (const field of spec.fields) {
        if (names.has(field.field_name)) continue;
        await input.client.createField(tableId, field);
        report.fieldsCreated.push({ table: spec.name, field: field.field_name });
      }
    }
    report.tableIds[spec.key] = tableId;
  }

  const skuTableId = report.tableIds.sku;
  const records = await input.client.listRecords(skuTableId);
  const have = new Set(
    records.map((record) => readText(record.fields.SKU)).filter((sku): sku is string => Boolean(sku)),
  );
  for (const seed of input.seeds) {
    if (have.has(seed.sku)) {
      report.seedsSkipped.push(seed.sku);
      continue;
    }
    const fields: Record<string, unknown> = {
      SKU: seed.sku,
      "Nama Varian": seed.namaVarian,
      Level: seed.level,
      Tipe: seed.tipe,
      "Stok Ready": seed.stokReady,
      "Lead Time Hari": seed.leadTimeHari,
      Catatan: seed.catatan,
      "Status PO Aktif": "Tidak Ada",
    };
    if (seed.hpp != null) fields.HPP = seed.hpp;
    if (seed.batasStok95 != null) fields["Batas Stok 95"] = seed.batasStok95;
    await input.client.createRecord(skuTableId, fields);
    report.seedsCreated.push(seed.sku);
  }

  return report;
}

function readText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  if (value && typeof value === "object" && "text" in value && typeof value.text === "string") return value.text;
  return "";
}
