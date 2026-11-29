import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDecision, propose, type ServiceDeps } from "../src/affiliate/service";
import { createKaloboostClient, kaloboostPreflight } from "../src/kaloboost/client";
import { normalizeHandle, passesFilters, planProspects, replyStatus } from "../src/kaloboost/filters";
import { syncKaloboost } from "../src/kaloboost/sync";
import type { KaloboostClient } from "../src/kaloboost/client";
import { blankCreator, createMemoryStores } from "../src/memory-store";
import { createMemoryState } from "../src/state";

const now = new Date("2026-11-29T04:00:00.000Z");

describe("prospects", () => {
  it("dedupes handles and keeps the existing creator", () => {
    expect(normalizeHandle(" @Rina ")).toBe("rina");
    const plan = planProspects(
      ["rina"],
      [
        { nama: "Rina", platformId: "@Rina", followers: 20_000, gmv: 100, category: "Beauty" },
        { nama: "Maya", platformId: "maya", followers: 8_000, gmv: 50, category: "Beauty" },
        { nama: "Maya lagi", platformId: "Maya", followers: 8_000, gmv: 50, category: "Beauty" },
      ],
    );
    expect(plan.create.map((row) => row.platformId)).toEqual(["maya"]);
    expect(plan.skipped).toEqual(["rina", "maya"]);
    expect(passesFilters(plan.create[0]!, { category: "beauty", followersMin: 1_000, followersMax: 10_000, gmvMin: 10 })).toBe(
      true,
    );
    expect(passesFilters(plan.create[0]!, { category: "electronics", followersMin: null, followersMax: null, gmvMin: null })).toBe(
      false,
    );
  });

  it("does not insert a duplicate row or overwrite a deal", async () => {
    const stores = createMemoryStores({
      creators: [blankCreator({ recordId: "rina", nama: "Rina", platformId: "rina", statusReachout: "Deal" })],
    });
    expect(await stores.creators.insertProspect({ nama: "Rina", platformId: "@RINA", gmv: 9, tier: "Micro" })).toBe("duplicate");
    expect(await stores.creators.insertProspect({ nama: "Maya", platformId: "maya", gmv: 20, tier: "Nano" })).toBe("created");
    expect((await stores.creators.list()).map((row) => row.platformId).sort()).toEqual(["maya", "rina"]);
    expect((await stores.creators.getById("rina"))?.statusReachout).toBe("Deal");
    expect((await stores.creators.list()).find((row) => row.platformId === "maya")?.statusReachout).toBe("Prospek");
  });

  it("moves a sent reachout to Dibalas and leaves a deal alone", () => {
    expect(replyStatus("Dikirim", "replied")).toBe("Dibalas");
    expect(replyStatus("Dikirim", "no_reply")).toBe("Tidak Respon");
    expect(replyStatus("Deal", "replied")).toBeNull();
    expect(replyStatus("Prospek", "no_reply")).toBeNull();
  });
});

describe("Kaloboost fallback", () => {
  it("treats a missing Kaloboost session as its own login, not the Kalodata cookie", () => {
    const missing = kaloboostPreflight({ hasSession: false, hasSelectors: true });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe("login_expired");
      expect(missing.detail).toContain("kalodata.com");
    }
    const noSelectors = kaloboostPreflight({ hasSession: true, hasSelectors: false });
    expect(noSelectors.ok).toBe(false);
    if (!noSelectors.ok) expect(noSelectors.reason).toBe("structure_changed");
  });

  it("pauses the job once and does not write prospects", async () => {
    const stores = createMemoryStores();
    const state = createMemoryState();
    const alerts: string[] = [];
    const client: KaloboostClient = {
      async search() {
        return { ok: false, reason: "captcha", detail: "slider" };
      },
      async pollReplies() {
        throw new Error("tidak boleh dipanggil");
      },
      async send() {
        throw new Error("tidak boleh kirim");
      },
    };
    const input = {
      client,
      creators: stores.creators,
      audit: stores.audit,
      state,
      alert: { async send(text: string) { alerts.push(text); } },
      filters: { category: "Beauty", followersMin: null, followersMax: null, gmvMin: null },
      now,
    };
    expect((await syncKaloboost(input)).paused).toBe(true);
    expect((await syncKaloboost({ ...input, now: new Date(now.getTime() + 1000) })).skippedJob).toBe(true);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("captcha");
    expect(await stores.creators.list()).toHaveLength(0);
  });

  it("does not send when live selectors are missing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kaloboost-"));
    const session = join(dir, "state.json");
    await writeFile(session, "{}");
    const client = createKaloboostClient({
      mode: "live",
      storageStatePath: session,
      searchUrl: "https://boost.kalowave.com/",
      selectors: { row: ".row", handle: ".handle" },
    });
    await expect(client.send({ platformId: "rina", text: "halo" })).rejects.toThrow(/tidak dikirim/);
  });
});

describe("reachout approval", () => {
  it("sends through Kaloboost only after an Affiliate Specialist approves", async () => {
    const stores = createMemoryStores();
    await stores.creators.insertProspect({ nama: "Nara", platformId: "nara", gmv: null, tier: "Micro" });
    const creator = (await stores.creators.list())[0]!;
    const sent: { platformId: string; text: string }[] = [];
    const chats: string[] = [];
    const service: ServiceDeps = {
      ...stores,
      state: createMemoryState(),
      affiliateChatConfigured: true,
      dailySendCap: 1,
      now: () => now,
      roleFor: (openId) => (openId === "ou_s" ? "affiliate_specialist" : null),
      sendCard: async () => ({ messageId: "card" }),
      chat: {
        async sendText(input) {
          chats.push(input.text);
          return { messageId: "tiktok" };
        },
      },
      outreach: {
        async send(input) {
          sent.push(input);
          return { messageId: "kb-1" };
        },
      },
    };
    const proposed = await propose(service, {
      actionType: "reachout_message",
      creatorId: creator.recordId,
      draft: "Halo Nara, LASHEOUL bulu mata tanpa lem.",
      requestId: `reachout:${creator.recordId}`,
    });
    expect(proposed.skipped).toBe(false);
    expect(sent).toHaveLength(0);
    expect(chats).toHaveLength(0);

    const denied = await handleDecision(service, {
      requestId: proposed.requestId,
      decision: "approve",
      openId: "ou_unknown",
      eventId: "evt-deny",
    });
    expect(denied.toastType).toBe("error");
    expect(sent).toHaveLength(0);

    const approved = await handleDecision(service, {
      requestId: proposed.requestId,
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-ok",
    });
    expect(approved.toastType).toBe("success");
    expect(sent).toEqual([{ platformId: "nara", text: "Halo Nara, LASHEOUL bulu mata tanpa lem." }]);
    expect(chats).toHaveLength(0);
    expect((await stores.creators.getById(creator.recordId))?.statusReachout).toBe("Dikirim");

    const again = await handleDecision(service, {
      requestId: proposed.requestId,
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-again",
    });
    expect(again.toast).toMatch(/sudah dieksekusi/);
    expect(sent).toHaveLength(1);
  });
});
