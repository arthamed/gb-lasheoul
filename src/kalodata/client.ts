import { access } from "node:fs/promises";
import type { KalodataSelectors } from "../config";
import { classifyKalodataPage, parseMetric, type RpaBlockReason } from "./detect";

export interface KalodataRow {
  platformId: string;
  statusVideo?: string;
  linkVideo?: string;
  views?: number;
  gmv?: number;
}

export type KalodataFetchResult =
  | { ok: true; skipped: true; reason: string }
  | { ok: true; skipped: false; rows: KalodataRow[] }
  | { ok: false; reason: RpaBlockReason; detail: string };

export interface KalodataClient {
  fetch(creators: { platformId: string }[]): Promise<KalodataFetchResult>;
}

export function createKalodataClient(options: {
  mode: "stub" | "live";
  storageStatePath: string;
  searchUrl: string;
  selectors: KalodataSelectors | null;
}): KalodataClient {
  if (options.mode !== "live") {
    return {
      async fetch() {
        return {
          ok: true,
          skipped: true,
          reason: "KALODATA_MODE=stub. Tidak ada data yang ditulis.",
        };
      },
    };
  }
  return {
    fetch: (creators) => fetchWithPlaywright({ ...options, creators }),
  };
}

export async function fetchWithPlaywright(options: {
  storageStatePath: string;
  searchUrl: string;
  selectors: KalodataSelectors | null;
  creators: { platformId: string }[];
}): Promise<KalodataFetchResult> {
  if (!options.selectors) {
    return {
      ok: false,
      reason: "structure_changed",
      detail:
        "KALODATA_SELECTORS_JSON kosong. Isi selector yang sudah dicek di halaman Kalodata sebelum mode live.",
    };
  }
  try {
    await access(options.storageStatePath);
  } catch {
    return {
      ok: false,
      reason: "login_expired",
      detail: `file sesi tidak ada: ${options.storageStatePath}`,
    };
  }

  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: options.storageStatePath });
    const page = await context.newPage();
    const rows: KalodataRow[] = [];
    for (const creator of options.creators) {
      if (!creator.platformId) continue;
      const url = options.searchUrl.includes("{id}")
        ? options.searchUrl.replaceAll("{id}", encodeURIComponent(creator.platformId))
        : options.searchUrl;
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const bodyText = await page.locator("body").innerText().catch(() => "");
      const title = await page.title().catch(() => "");
      const hasResultTable = (await page.locator(options.selectors.row).count().catch(() => 0)) > 0;
      const classified = classifyKalodataPage({
        url: page.url(),
        title,
        bodyText,
        hasResultTable,
      });
      if (!classified.ok) return classified;

      const gmvText = await page.locator(options.selectors.gmv).first().innerText().catch(() => "");
      const viewsText = await page.locator(options.selectors.views).first().innerText().catch(() => "");
      const link = await page.locator(options.selectors.link).first().getAttribute("href").catch(() => null);
      const statusText = await page.locator(options.selectors.status).first().innerText().catch(() => "");
      const gmv = parseMetric(gmvText);
      const views = parseMetric(viewsText);
      rows.push({
        platformId: creator.platformId,
        ...(gmv != null ? { gmv } : {}),
        ...(views != null ? { views } : {}),
        ...(link ? { linkVideo: link } : {}),
        statusVideo: statusFromText(statusText, Boolean(link)),
      });
    }
    return { ok: true, skipped: false, rows };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "playwright gagal";
    return { ok: false, reason: "structure_changed", detail };
  } finally {
    await browser.close();
  }
}

function statusFromText(text: string, hasLink: boolean): string {
  const lower = text.toLowerCase();
  if (/hapus|delete|removed/.test(lower)) return "Dihapus";
  if (/tayang|posted|live video|published/.test(lower) || hasLink) return "Tayang";
  if (/belum/.test(lower)) return "Belum Tayang";
  return "Tidak Diketahui";
}
