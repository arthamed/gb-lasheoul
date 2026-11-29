import type { SkuLevel } from "./domain";

export interface SkuSeed {
  sku: string;
  namaVarian: string;
  level: SkuLevel;
  hpp: number | null;
  batasStok95: number | null;
  leadTimeHari: number;
  catatan: string;
}

/**
 * The blueprint names these variants and calls Doll Face and Baby Doll Hero examples.
 * It does not include the other codes, HPP, or the 95% stock threshold.
 * UNSET- codes are refused by a real Lark setup unless --allow-incomplete-catalog is passed.
 */
export const skuSeed: SkuSeed[] = [
  {
    sku: "UNSET-DOLL-FACE",
    namaVarian: "Doll Face",
    level: "Hero",
    hpp: null,
    batasStok95: null,
    leadTimeHari: 7,
    catatan:
      "Placeholder. Blueprint menandai Doll Face sebagai contoh Hero. Ganti kode, HPP, dan Batas Stok 95 sebelum go-live.",
  },
  {
    sku: "UNSET-BABY-DOLL",
    namaVarian: "Baby Doll",
    level: "Hero",
    hpp: null,
    batasStok95: null,
    leadTimeHari: 7,
    catatan:
      "Placeholder. Blueprint menandai Baby Doll sebagai contoh Hero. Ganti kode, HPP, dan Batas Stok 95 sebelum go-live.",
  },
  {
    sku: "UNSET-DAY-DREAM",
    namaVarian: "Day Dream",
    level: "Second",
    hpp: null,
    batasStok95: null,
    leadTimeHari: 7,
    catatan: "Placeholder. Disebut di blueprint. Level belum dikunci owner; Second sampai dikoreksi.",
  },
  {
    sku: "UNSET-PEACHY",
    namaVarian: "Peachy",
    level: "Second",
    hpp: null,
    batasStok95: null,
    leadTimeHari: 7,
    catatan: "Placeholder. Disebut di blueprint. Level belum dikunci owner; Second sampai dikoreksi.",
  },
  {
    sku: "UNSET-BUTTER-CUP",
    namaVarian: "Butter Cup",
    level: "Second",
    hpp: null,
    batasStok95: null,
    leadTimeHari: 7,
    catatan: "Placeholder. Disebut di blueprint. Level belum dikunci owner; Second sampai dikoreksi.",
  },
  {
    sku: "UNSET-PENJEPIT",
    namaVarian: "Penjepit Bulu Mata",
    level: "Second",
    hpp: null,
    batasStok95: null,
    leadTimeHari: 7,
    catatan: "Placeholder aksesoris dari blueprint. Level belum dikunci owner.",
  },
];

export function catalogProblems(rows: SkuSeed[]): string[] {
  const problems: string[] = [];
  if (rows.length !== 28) {
    problems.push(`katalog punya ${rows.length} SKU, perlu 28 sebelum go-live`);
  }
  for (const row of rows) {
    if (!row.sku || row.sku.startsWith("UNSET-")) {
      problems.push(`${row.sku || "(kosong)"} masih placeholder`);
    }
    if (row.hpp == null) problems.push(`${row.sku} HPP kosong`);
    if (row.batasStok95 == null) problems.push(`${row.sku} Batas Stok 95 kosong`);
  }
  return problems;
}
