import { describe, expect, it } from "vitest";
import { syncBigSeller } from "../src/bigseller/sync";
import {
  BigSellerNotConfiguredError,
  computeDailyAverage,
  createBigSellerClient,
  parseInventory,
  parseSalesLines,
  type BigSellerClient,
} from "../src/bigseller/client";
import { classifyKalodataPage, parseMetric } from "../src/kalodata/detect";
import { syncKalodata, type AlertSink } from "../src/kalodata/sync";
import type { KalodataClient } from "../src/kalodata/client";
import { runJobs } from "../src/jobs/run";
import { blankCreator, createMemoryStores } from "../src/memory-store";
import { createMemoryState } from "../src/state";
import { createSellerChat, signTikTok, tiktokStringToSign } from "../src/tiktok/chat";
import type { ServiceDeps } from "../src/affiliate/service";
import type { SkuRow } from "../src/domain";

const now = new Date("2026-11-29T01:00:00.000Z");

function sku(code: string, das: number | null): SkuRow {
  return {
    recordId: code,
    sku: code,
    namaVarian: code,
    level: "Second",
    hpp: null,
    stokReady: 8,
    das,
    das14: das,
    das30: das,
    leadTimeHari: 7,
    batasStok95: null,
    statusPo: null,
    catatan: "",
  };
}

describe("BigSeller", () => {
  it("parses stock, including an explicit zero, and rejects an unknown body", () => {
    expect(parseInventory({ data: { list: [{ sku: "A", available: 0 }, { merchantSku: "A", ready: 2 }] } })).toEqual([
      { sku: "A", ready: 2 },
    ]);
    expect(parseInventory({ data: { list: [] } })).toEqual([]);
    expect(() => parseInventory({ unexpected: true })).toThrow(/Jangan menulis 0/);
  });

  it("does not zero DAS when the sales pull fails, and does not zero SKUs absent from a successful pull", async () => {
    const stores = createMemoryStores({ skus: [sku("A", 9), sku("B", 4)] });
    const failing: BigSellerClient = {
      label: "test",
      async getInventory() {
        return [
          { sku: "A", ready: 0 },
          { sku: "B", ready: 5 },
        ];
      },
      async getSalesLines() {
        throw new BigSellerNotConfiguredError("endpoint order belum dikonfirmasi");
      },
    };
    const failed = await syncBigSeller({ client: failing, skus: stores.skus, audit: stores.audit, now });
    expect(failed.dasUpdated).toBe(0);
    expect((await stores.skus.getBySku("A"))?.stokReady).toBe(0);
    expect((await stores.skus.getBySku("A"))?.das).toBe(9);
    expect((await stores.skus.getBySku("B"))?.das).toBe(4);

    const lines = parseSalesLines({
      data: {
        orders: [
          {
            order_time: "2026-11-28T00:00:00.000Z",
            items: [{ sku: "A", quantity: 14 }],
          },
        ],
      },
    });
    const averages = computeDailyAverage(lines, now);
    expect(averages.get("A")?.das7).toBe(2);
    expect(averages.has("B")).toBe(false);

    const partial: BigSellerClient = {
      label: "test",
      async getInventory() {
        return [{ sku: "A", ready: 1 }];
      },
      async getSalesLines() {
        return lines;
      },
    };
    await syncBigSeller({ client: partial, skus: stores.skus, audit: stores.audit, now: new Date(now.getTime() + 1000) });
    expect((await stores.skus.getBySku("A"))?.das).toBe(2);
    expect((await stores.skus.getBySku("B"))?.das).toBe(4);
  });

  it("does not write stock when the client is not configured", async () => {
    const stores = createMemoryStores({ skus: [sku("A", 9)] });
    const client: BigSellerClient = {
      label: "stub",
      async getInventory() {
        throw new BigSellerNotConfiguredError("stub");
      },
      async getSalesLines() {
        throw new BigSellerNotConfiguredError("stub");
      },
    };
    const result = await syncBigSeller({ client, skus: stores.skus, audit: stores.audit, now });
    expect(result.skipped).toBe(true);
    expect((await stores.skus.getBySku("A"))?.stokReady).toBe(8);
  });
});

describe("Kalodata", () => {
  it("classifies login, captcha, and a changed page", () => {
    expect(classifyKalodataPage({ url: "https://www.kalodata.com/login", title: "", bodyText: "", hasResultTable: false }).ok).toBe(
      false,
    );
    expect(
      classifyKalodataPage({
        url: "https://www.kalodata.com/creator",
        title: "Verify",
        bodyText: "Please complete the captcha",
        hasResultTable: true,
      }),
    ).toEqual({ ok: false, reason: "captcha", detail: expect.stringContaining("captcha") as unknown as string });
    expect(
      classifyKalodataPage({
        url: "https://www.kalodata.com/creator",
        title: "Creator",
        bodyText: "dashboard",
        hasResultTable: false,
      }),
    ).toMatchObject({ ok: false, reason: "structure_changed" });
    expect(
      classifyKalodataPage({
        url: "https://www.kalodata.com/creator",
        title: "Creator",
        bodyText: "gmv",
        hasResultTable: true,
      }).ok,
    ).toBe(true);
  });

  it("parses grouped IDR amounts and leaves garbage unread", () => {
    expect(parseMetric("Rp 1.250.000")).toBe(1_250_000);
    expect(parseMetric("12,5")).toBe(12.5);
    expect(parseMetric("n/a")).toBeNull();
  });

  it("pauses the job and alerts once", async () => {
    const stores = createMemoryStores({
      creators: [blankCreator({ recordId: "c1", nama: "Rina", platformId: "rina", gmv: 10 })],
    });
    const state = createMemoryState();
    const alerts: string[] = [];
    const alert: AlertSink = { async send(text) { alerts.push(text); } };
    const client: KalodataClient = {
      async fetch() {
        return { ok: false, reason: "login_expired", detail: "storage state missing" };
      },
    };
    const input = { client, creators: stores.creators, audit: stores.audit, state, alert, now };
    expect((await syncKalodata(input)).paused).toBe(true);
    expect((await syncKalodata({ ...input, now: new Date(now.getTime() + 1000) })).skipped).toBe(true);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("login_expired");
    expect((await stores.creators.getById("c1"))?.gmv).toBe(10);
  });
});

describe("jobs and TikTok sign", () => {
  it("skips sync jobs while the agent is stopped", async () => {
    const stores = createMemoryStores();
    const state = createMemoryState();
    await state.stop("owner", now);
    let called = false;
    const service = { now: () => now } as ServiceDeps;
    const result = await runJobs(
      {
        ...stores,
        state,
        bigseller: {
          label: "test",
          async getInventory() {
            called = true;
            return [];
          },
          async getSalesLines() {
            return [];
          },
        },
        kalodata: { async fetch() { called = true; return { ok: true, skipped: true, reason: "" }; } },
        alert: { async send() { called = true; } },
        service,
        now: () => now,
      },
      ["bigseller", "kalodata", "overdue"],
    );
    expect(result.skipped).toBe(true);
    expect(called).toBe(false);
  });

  it("signs TikTok requests with sorted params and excludes the access token", () => {
    const query = { timestamp: "10", app_key: "key", shop_cipher: "shop", access_token: "secret-token" };
    const body = "{\"msg_type\":\"TEXT\"}";
    const signed = tiktokStringToSign({ secret: "appsecret", path: "/affiliate_seller/202412/conversations/1/messages", query, body });
    expect(signed.startsWith("appsecret/affiliate_seller")).toBe(true);
    expect(signed).toContain("app_keykey");
    expect(signed).toContain("shop_ciphershop");
    expect(signed).toContain("timestamp10");
    expect(signed).not.toContain("secret-token");
    expect(signed.endsWith(`${body}appsecret`)).toBe(true);
    expect(signTikTok({ secret: "appsecret", path: "/p", query: { b: "2", a: "1" }, body: "" })).toHaveLength(64);
  });

  it("refuses to pretend a stub can send chat or read BigSeller", async () => {
    const chat = createSellerChat({
      mode: "stub",
      appKey: "",
      appSecret: "",
      accessToken: "",
      shopCipher: "",
      apiBase: "https://open-api.tiktokglobalshop.com",
    });
    await expect(chat.sendText({ creatorOpenId: "x", text: "hai" })).rejects.toThrow(/belum dikonfigurasi/);
    const bigseller = createBigSellerClient({
      mode: "live",
      baseUrl: "https://example.invalid",
      appId: "id",
      appKey: "key",
      accessToken: "token",
      pathsConfirmed: false,
      paths: { inventory: "/inventory", orderIds: "/orders", orderDetails: "/details" },
    });
    await expect(bigseller.getInventory()).rejects.toThrow(/PATHS_CONFIRMED/);
  });
});
