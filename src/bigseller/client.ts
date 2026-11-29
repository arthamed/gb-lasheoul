export interface InventoryRow {
  sku: string;
  ready: number;
}

export interface SalesLine {
  sku: string;
  qty: number;
  orderedAt: string;
}

export interface BigSellerClient {
  /** Human-readable mode for logs. */
  readonly label: string;
  getInventory(): Promise<InventoryRow[]>;
  getSalesLines(range: { from: Date; to: Date }): Promise<SalesLine[]>;
}

export class BigSellerNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BigSellerNotConfiguredError";
  }
}

export class BigSellerParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BigSellerParseError";
  }
}

const SKU_KEYS = ["sku", "merchantsku", "sku_code", "skucode", "merchant_sku", "sku_id"];
const QTY_KEYS = ["available", "availableqty", "ready", "ready_stock", "availablestock", "stock"];
const ITEM_SKU_KEYS = ["sku", "merchantsku", "sku_code", "skucode", "merchant_sku"];
const ITEM_QTY_KEYS = ["quantity", "qty", "num", "count"];
const TIME_KEYS = ["order_time", "ordertime", "created_at", "createtime", "order_date", "pay_time"];

function keyOf(key: string): string {
  return key.toLowerCase().replace(/[\s_-]/g, "");
}

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const [key, value] of Object.entries(obj)) {
    if (keys.includes(keyOf(key))) return value;
  }
  return undefined;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function walk(value: unknown, visit: (obj: Record<string, unknown>) => void, depth = 0): void {
  if (depth > 6 || value == null) return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit, depth + 1);
    return;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    visit(obj);
    for (const child of Object.values(obj)) walk(child, visit, depth + 1);
  }
}

/**
 * Tolerant reader for the private BigSeller inventory payload.
 * A body we cannot understand throws. It never becomes ready=0.
 * An explicit empty list is a successful empty result.
 */
export function parseInventory(payload: unknown): InventoryRow[] {
  if (payload == null || typeof payload !== "object") {
    throw new BigSellerParseError("payload inventori bukan objek");
  }
  const rows: InventoryRow[] = [];
  walk(payload, (obj) => {
    const sku = pick(obj, SKU_KEYS);
    const qty = pick(obj, QTY_KEYS);
    if (typeof sku !== "string" || !sku.trim()) return;
    const ready = asNumber(qty);
    if (ready == null) return;
    rows.push({ sku: sku.trim(), ready });
  });
  if (rows.length === 0 && !containsEmptyList(payload)) {
    throw new BigSellerParseError(
      "payload inventori tidak berisi SKU dan stok. Jangan menulis 0. Samakan parser dengan PDF API BigSeller.",
    );
  }
  const summed = new Map<string, number>();
  for (const row of rows) summed.set(row.sku, (summed.get(row.sku) ?? 0) + row.ready);
  return [...summed.entries()].map(([sku, ready]) => ({ sku, ready }));
}

export function parseSalesLines(payload: unknown): SalesLine[] {
  if (payload == null || typeof payload !== "object") {
    throw new BigSellerParseError("payload order bukan objek");
  }
  const lines: SalesLine[] = [];
  walk(payload, (obj) => {
    const time = pick(obj, TIME_KEYS);
    const items = obj.items ?? obj.itemList ?? obj.item_list ?? obj.skuList ?? obj.sku_list;
    if (!Array.isArray(items) || time == null) return;
    const orderedAt = normalizeTime(time);
    if (!orderedAt) return;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const sku = pick(item as Record<string, unknown>, ITEM_SKU_KEYS);
      const qty = asNumber(pick(item as Record<string, unknown>, ITEM_QTY_KEYS));
      if (typeof sku !== "string" || !sku.trim() || qty == null) continue;
      lines.push({ sku: sku.trim(), qty, orderedAt });
    }
  });
  if (lines.length === 0 && !containsEmptyList(payload)) {
    throw new BigSellerParseError(
      "payload order tidak berisi baris SKU. DAS tidak diubah. Samakan parser dengan PDF API BigSeller.",
    );
  }
  return lines;
}

function normalizeTime(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const millis = value < 10_000_000_000 ? value * 1000 : value;
    return new Date(millis).toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return null;
}

function containsEmptyList(payload: unknown): boolean {
  let found = false;
  walk(payload, (obj) => {
    for (const value of Object.values(obj)) {
      if (Array.isArray(value) && value.length === 0) found = true;
    }
  });
  return found;
}

export function computeDailyAverage(lines: SalesLine[], asOf: Date): Map<string, { das7: number; das14: number; das30: number }> {
  const totals = new Map<string, { d7: number; d14: number; d30: number }>();
  const asOfMs = asOf.getTime();
  for (const line of lines) {
    const at = Date.parse(line.orderedAt);
    if (Number.isNaN(at) || at > asOfMs) continue;
    const ageDays = (asOfMs - at) / 86_400_000;
    if (ageDays > 30) continue;
    const bucket = totals.get(line.sku) ?? { d7: 0, d14: 0, d30: 0 };
    bucket.d30 += line.qty;
    if (ageDays <= 14) bucket.d14 += line.qty;
    if (ageDays <= 7) bucket.d7 += line.qty;
    totals.set(line.sku, bucket);
  }
  const out = new Map<string, { das7: number; das14: number; das30: number }>();
  for (const [sku, bucket] of totals) {
    out.set(sku, {
      das7: round2(bucket.d7 / 7),
      das14: round2(bucket.d14 / 14),
      das30: round2(bucket.d30 / 30),
    });
  }
  return out;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

const NOT_CONFIGURED =
  "BigSeller belum dikonfigurasi. API resmi bersifat privat: minta PDF integrasi, app_id, app_key, access_token, dan base URL. " +
  "Nama method yang disebut publik: getInventoryListDetail, getOrderIds, getOrderDetails. " +
  "Path HTTP di env adalah placeholder dan tidak dipanggil sampai BIGSELLER_MODE=live, BIGSELLER_PATHS_CONFIRMED=true, dan kredensial terisi. " +
  "Skema tanda tangan request tidak didokumentasikan publik, jadi client ini tidak menebak tanda tangan.";

export function createBigSellerClient(options: {
  mode: "stub" | "live";
  baseUrl: string;
  appId: string;
  appKey: string;
  accessToken: string;
  pathsConfirmed: boolean;
  paths: { inventory: string; orderIds: string; orderDetails: string };
  fetchImpl?: typeof fetch;
}): BigSellerClient {
  const ready =
    options.mode === "live" &&
    options.pathsConfirmed &&
    Boolean(options.baseUrl && options.appId && options.appKey && options.accessToken);
  if (!ready) {
    return {
      label: "stub",
      async getInventory() {
        throw new BigSellerNotConfiguredError(NOT_CONFIGURED);
      },
      async getSalesLines() {
        throw new BigSellerNotConfiguredError(NOT_CONFIGURED);
      },
    };
  }

  const call = async (path: string, body: unknown): Promise<unknown> => {
    const response = await (options.fetchImpl ?? fetch)(`${options.baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // Header names are NOT confirmed. Replace them with the private PDF before relying on live mode.
        "app-id": options.appId,
        "app-key": options.appKey,
        "access-token": options.accessToken,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new BigSellerParseError(`BigSeller HTTP ${response.status} pada ${path}`);
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new BigSellerParseError(`BigSeller mengembalikan non-JSON pada ${path}`);
    }
  };

  return {
    label: "live",
    async getInventory() {
      return parseInventory(await call(options.paths.inventory, {}));
    },
    async getSalesLines(range) {
      const listed = await call(options.paths.orderIds, {
        start_time: range.from.toISOString(),
        end_time: range.to.toISOString(),
      });
      const detailed = await call(options.paths.orderDetails, { source: listed });
      return parseSalesLines(detailed);
    },
  };
}
