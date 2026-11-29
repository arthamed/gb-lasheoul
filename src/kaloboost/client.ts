import { access } from "node:fs/promises";
import type { KaloboostSelectors } from "../config";
import { classifyKalodataPage, parseMetric, type RpaBlockReason } from "../kalodata/detect";
import type { OutreachCandidate, ReplySignal } from "./filters";

/**
 * Kaloboost (https://boost.kalowave.com) is Kalodata's outreach product.
 * The login uses the same Kalodata account, but the cookie is on kalowave.com,
 * not kalodata.com, so a Kalodata storage state does not sign you in here.
 * Capture KALOBOOST_STORAGE_STATE from a browser already logged into Kaloboost.
 * The main Kalodata account cannot be logged in twice at once; don't run the
 * Kalodata and Kaloboost browsers together on that same main account.
 *
 * Reachout is sent from Kaloboost, which messages by creator handle after the
 * shop is linked. TikTok Seller Center IM needs a creator_open_id this search
 * does not return, so it is not used for prospects.
 */

export type KaloboostResult<T> =
  | { ok: true; skipped: true; reason: string; value: T }
  | { ok: true; skipped: false; value: T }
  | { ok: false; reason: RpaBlockReason; detail: string };

export interface KaloboostClient {
  search(): Promise<KaloboostResult<OutreachCandidate[]>>;
  pollReplies(platformIds: string[]): Promise<KaloboostResult<{ platformId: string; signal: ReplySignal }[]>>;
  send(input: { platformId: string; text: string }): Promise<{ messageId: string }>;
}

export class KaloboostNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KaloboostNotConfiguredError";
  }
}

export function kaloboostPreflight(input: {
  hasSession: boolean;
  hasSelectors: boolean;
}): { ok: true } | { ok: false; reason: RpaBlockReason; detail: string } {
  if (!input.hasSession) {
    return {
      ok: false,
      reason: "login_expired",
      detail:
        "File sesi Kaloboost tidak ada. Login Kalodata di kalodata.com tidak dipakai bersama; isi KALOBOOST_STORAGE_STATE dari boost.kalowave.com.",
    };
  }
  if (!input.hasSelectors) {
    return {
      ok: false,
      reason: "structure_changed",
      detail: "KALOBOOST_SELECTORS_JSON kosong. Selector halaman Kaloboost belum dikonfirmasi, jadi tidak ada yang dikirim atau di-scrape.",
    };
  }
  return { ok: true };
}

const NOT_CONFIGURED =
  "Kaloboost belum dikonfigurasi. Reachout prospek hanya lewat Kaloboost setelah approval, dan mode stub tidak mengirim.";

export function createKaloboostClient(options: {
  mode: "stub" | "live";
  storageStatePath: string;
  searchUrl: string;
  selectors: KaloboostSelectors | null;
}): KaloboostClient {
  if (options.mode !== "live") {
    return {
      async search() {
        return { ok: true, skipped: true, reason: "KALOBOOST_MODE=stub. Tidak ada prospek yang ditulis.", value: [] };
      },
      async pollReplies() {
        return { ok: true, skipped: true, reason: "KALOBOOST_MODE=stub. Status balasan tidak diubah.", value: [] };
      },
      async send() {
        throw new KaloboostNotConfiguredError(NOT_CONFIGURED);
      },
    };
  }
  return {
    search: () => searchLive(options),
    pollReplies: (ids) => pollLive(options, ids),
    send: (input) => sendLive(options, input),
  };
}

async function gate(options: { storageStatePath: string; selectors: KaloboostSelectors | null }) {
  let hasSession = false;
  try {
    await access(options.storageStatePath);
    hasSession = true;
  } catch {
    hasSession = false;
  }
  return kaloboostPreflight({ hasSession, hasSelectors: Boolean(options.selectors?.row && options.selectors.handle) });
}

async function searchLive(options: {
  storageStatePath: string;
  searchUrl: string;
  selectors: KaloboostSelectors | null;
}): Promise<KaloboostResult<OutreachCandidate[]>> {
  const ready = await gate(options);
  if (!ready.ok) return ready;
  const selectors = options.selectors;
  if (!selectors) return kaloboostPreflight({ hasSession: true, hasSelectors: false }) as { ok: false; reason: RpaBlockReason; detail: string };
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: options.storageStatePath });
    const page = await context.newPage();
    await page.goto(options.searchUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
    const bodyText = await page.locator("body").innerText().catch(() => "");
    const title = await page.title().catch(() => "");
    const hasResultTable = (await page.locator(selectors.row).count().catch(() => 0)) > 0;
    const classified = classifyKalodataPage({ url: page.url(), title, bodyText, hasResultTable });
    if (!classified.ok) return classified;
    const rows = page.locator(selectors.row);
    const count = await rows.count();
    const candidates: OutreachCandidate[] = [];
    for (let index = 0; index < count; index += 1) {
      const row = rows.nth(index);
      const handle = (await row.locator(selectors.handle).innerText().catch(() => "")).trim();
      if (!handle) continue;
      const nama = selectors.name ? (await row.locator(selectors.name).innerText().catch(() => "")).trim() : handle;
      const followers = selectors.followers ? parseMetric(await row.locator(selectors.followers).innerText().catch(() => "")) : null;
      const gmv = selectors.gmv ? parseMetric(await row.locator(selectors.gmv).innerText().catch(() => "")) : null;
      const category = selectors.category ? (await row.locator(selectors.category).innerText().catch(() => "")).trim() : "";
      candidates.push({ nama: nama || handle, platformId: handle, followers, gmv, category });
    }
    return { ok: true, skipped: false, value: candidates };
  } catch (error) {
    return { ok: false, reason: "structure_changed", detail: error instanceof Error ? error.message : "playwright gagal" };
  } finally {
    await browser.close();
  }
}

async function pollLive(
  options: { storageStatePath: string; searchUrl: string; selectors: KaloboostSelectors | null },
  platformIds: string[],
): Promise<KaloboostResult<{ platformId: string; signal: ReplySignal }[]>> {
  const ready = await gate(options);
  if (!ready.ok) return ready;
  void platformIds;
  return {
    ok: true,
    skipped: true,
    reason: options.selectors?.reply
      ? "Pembacaan balasan Kaloboost belum dikonfirmasi terhadap halaman live. Status tidak diubah."
      : "Selector balasan Kaloboost kosong. Status tidak diubah.",
    value: [],
  };
}

async function sendLive(
  options: { storageStatePath: string; selectors: KaloboostSelectors | null },
  input: { platformId: string; text: string },
): Promise<{ messageId: string }> {
  const ready = await gate({ storageStatePath: options.storageStatePath, selectors: options.selectors });
  if (!ready.ok) throw new KaloboostNotConfiguredError(ready.detail);
  if (!options.selectors?.messageInput || !options.selectors.sendButton) {
    throw new KaloboostNotConfiguredError("Selector kirim Kaloboost kosong. Pesan tidak dikirim.");
  }
  void input;
  throw new KaloboostNotConfiguredError(
    "Alur klik kirim Kaloboost belum dikonfirmasi. Pesan tidak dikirim sampai selector dan alurnya dicek di boost.kalowave.com.",
  );
}
