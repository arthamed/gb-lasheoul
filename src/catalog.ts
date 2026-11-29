import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SkuLevel } from "./domain";

export type SkuType = "single" | "bundle" | "accessory";

export interface SkuSeed {
  sku: string;
  namaVarian: string;
  level: SkuLevel;
  tipe: SkuType;
  hpp: number;
  /** Whole-warehouse available from the BigSeller export. First seed only; later syncs own this column. */
  stokReady: number;
  /** Set only for Hero. 95% of the export's available quantity, rounded. */
  batasStok95: number | null;
  leadTimeHari: number;
  catatan: string;
}

/** Owner, 29 Nov 2026: only these two are Hero. Everything else is Second. */
export const HERO_SKUS = ["LSL-8", "LSL-5"] as const;

export const CATALOG_SIZE = 37;

const csvPath = join(dirname(fileURLToPath(import.meta.url)), "../catalog/lasheoul-sku-bigseller.csv");

export function heroStockFloor(available: number): number {
  return Math.round(available * 0.95);
}

function parseType(value: string): SkuType {
  if (value === "single" || value === "bundle" || value === "accessory") return value;
  throw new Error(`tipe SKU tidak dikenal: ${value}`);
}

export function seedFromCsv(csv: string): SkuSeed[] {
  const lines = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const header = lines[0]?.split(",") ?? [];
  const expected = ["sku", "name", "available", "cost_idr", "type"];
  if (header.join(",") !== expected.join(",")) {
    throw new Error(`header CSV SKU harus ${expected.join(",")}`);
  }
  return lines.slice(1).map((line) => {
    const [sku, name, availableRaw, costRaw, typeRaw] = line.split(",");
    if (!sku || !name || availableRaw === undefined || costRaw === undefined || !typeRaw) {
      throw new Error(`baris CSV tidak lengkap: ${line}`);
    }
    const available = Number(availableRaw);
    const hpp = Number(costRaw);
    const hero = (HERO_SKUS as readonly string[]).includes(sku);
    return {
      sku,
      namaVarian: name,
      level: hero ? "Hero" : "Second",
      tipe: parseType(typeRaw),
      hpp,
      stokReady: available,
      batasStok95: hero ? heroStockFloor(available) : null,
      leadTimeHari: 7,
      catatan: "WH Lasheoul. HPP = weighted average cost BigSeller. Stok awal dari ekspor yang sama.",
    };
  });
}

export const skuSeed: SkuSeed[] = seedFromCsv(readFileSync(csvPath, "utf8"));

export function catalogProblems(rows: SkuSeed[]): string[] {
  const problems: string[] = [];
  if (rows.length !== CATALOG_SIZE) {
    problems.push(`katalog punya ${rows.length} SKU, perlu ${CATALOG_SIZE}`);
  }
  const heroes = rows.filter((row) => row.level === "Hero").map((row) => row.sku);
  const expectedHeroes = [...HERO_SKUS];
  if (heroes.length !== expectedHeroes.length || heroes.some((sku) => !expectedHeroes.includes(sku as (typeof HERO_SKUS)[number]))) {
    problems.push(`Hero harus ${expectedHeroes.join(" dan ")}, ketemu ${heroes.join(", ") || "tidak ada"}`);
  }
  for (const row of rows) {
    if (!row.sku || row.sku.startsWith("UNSET-")) problems.push(`${row.sku || "(kosong)"} masih placeholder`);
    if (!Number.isFinite(row.hpp)) problems.push(`${row.sku} HPP kosong`);
    if (!Number.isFinite(row.stokReady)) problems.push(`${row.sku} stok kosong`);
    if (row.level === "Hero" && row.batasStok95 == null) problems.push(`${row.sku} Batas Stok 95 kosong`);
    if (row.level !== "Hero" && row.batasStok95 != null) problems.push(`${row.sku} bukan Hero dan tidak perlu Batas Stok 95`);
  }
  return problems;
}
