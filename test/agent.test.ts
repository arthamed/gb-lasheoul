import { describe, expect, it } from "vitest";
import { runAffiliateAgent, type AgentDeps } from "../src/affiliate/agent";
import { classifyCreator } from "../src/affiliate/classify";
import { AFFILIATE_SYSTEM_PROMPT } from "../src/affiliate/prompt";
import { handleDecision, type ServiceDeps } from "../src/affiliate/service";
import { clampLoopCap } from "../src/config";
import type { LlmClient } from "../src/llm/client";
import { blankCreator, createMemoryStores } from "../src/memory-store";
import { createMemoryState } from "../src/state";
import type { CreatorRow, SkuRow } from "../src/domain";

const now = new Date("2026-11-29T04:00:00.000Z");
const received = "2026-11-15T02:00:00.000Z";

function hero(): SkuRow {
  return {
    recordId: "sku-doll",
    sku: "DOLL-FACE",
    namaVarian: "Doll Face",
    level: "Hero",
    hpp: 9000,
    stokReady: 2,
    das: 1,
    das14: 1,
    das30: 1,
    leadTimeHari: 7,
    batasStok95: 30,
    statusPo: "Tidak Ada",
    catatan: "",
  };
}

function creator(partial: Partial<CreatorRow> & Pick<CreatorRow, "recordId" | "nama">): CreatorRow {
  return blankCreator({
    statusReachout: "Belum",
    jenisDeal: "Belum",
    statusApprove: "Belum",
    tglTerima: null,
    gmv: null,
    biayaSampel: null,
    ...partial,
  });
}

function env(options: {
  creators: CreatorRow[];
  llm?: LlmClient;
  loopCap?: number;
  budget?: number;
  cap?: number;
  timeoutMs?: number;
}) {
  const stores = createMemoryStores({ skus: [hero()], creators: options.creators });
  const state = createMemoryState();
  const cards: unknown[] = [];
  const chats: string[] = [];
  const alerts: string[] = [];
  const service: ServiceDeps = {
    ...stores,
    state,
    affiliateChatConfigured: true,
    dailySendCap: options.cap ?? 20,
    now: () => now,
    roleFor: (openId) => (openId === "ou_s" ? "affiliate_specialist" : openId === "ou_m" ? "manager" : null),
    sendCard: async (card) => {
      cards.push(card);
      return { messageId: `card-${cards.length}` };
    },
    chat: {
      async sendText(input) {
        chats.push(input.text);
        return { messageId: "msg" };
      },
    },
  };
  const deps: AgentDeps = {
    service,
    audit: stores.audit,
    state,
    llm: options.llm ?? {
      async complete() {
        return { text: "kalimat saja", promptTokens: 1, completionTokens: 1 };
      },
    },
    alert: { async send(text) { alerts.push(text); } },
    now: () => now,
    loopCap: options.loopCap ?? 6,
    toolTimeoutMs: options.timeoutMs ?? 1000,
    dailyTokenBudget: options.budget ?? 20_000,
    dailySendCap: options.cap ?? 20,
  };
  return { ...stores, service, cards, chats, alerts, deps };
}

describe("classifyCreator", () => {
  it("labels the fixture rows from the tracker, not from a model", () => {
    expect(classifyCreator(creator({ recordId: "1", nama: "Dita", statusReachout: "Dikirim" }), now).status).toBe("awaiting_reply");
    expect(
      classifyCreator(creator({ recordId: "2", nama: "Rina", statusReachout: "Deal", jenisDeal: "Live" }), now).status,
    ).toBe("deal_live");
    expect(
      classifyCreator(creator({ recordId: "3", nama: "Ayu", statusReachout: "Deal", jenisDeal: "Content" }), now).status,
    ).toBe("deal_content");
    expect(
      classifyCreator(
        creator({ recordId: "4", nama: "Sari", statusApprove: "Disetujui", resi: "JX1", jenisDeal: "Live", statusReachout: "Deal" }),
        now,
      ).status,
    ).toBe("sample_shipped");
    expect(
      classifyCreator(creator({ recordId: "5", nama: "Nina", tglTerima: "2026-11-28T02:00:00.000Z" }), now).status,
    ).toBe("sample_received");
    expect(
      classifyCreator(creator({ recordId: "6", nama: "Rina", tglTerima: "2026-11-26T02:00:00.000Z", skuSampel: "DOLL-FACE" }), now).status,
    ).toBe("overdue_h3");
    expect(
      classifyCreator(creator({ recordId: "7", nama: "Maya", tglTerima: "2026-11-22T02:00:00.000Z", skuSampel: "BUTTER-CUP" }), now).status,
    ).toBe("overdue_h7");
    expect(
      classifyCreator(creator({ recordId: "8", nama: "Lala", tglTerima: "2026-11-20T02:00:00.000Z", linkVideo: "https://vt.tiktok.com/x" }), now).status,
    ).toBe("posted");
    const closed = { tglTerima: received, followupH3: "Terkirim", followupH7: "Terkirim", biayaSampel: 10_000 };
    expect(classifyCreator(creator({ recordId: "9", nama: "Peachy", ...closed, gmv: 4_000 }), now).status).toBe("stop");
    expect(classifyCreator(creator({ recordId: "10", nama: "Day", ...closed, gmv: 20_000 }), now).status).toBe("monitor");
    expect(classifyCreator(creator({ recordId: "11", nama: "Baby", ...closed, gmv: 40_000 }), now).status).toBe("scale");
  });
});

describe("affiliate agent", () => {
  it("keeps placeholder few-shots in the prompt", () => {
    expect(AFFILIATE_SYSTEM_PROMPT).toContain("PLACEHOLDER");
    expect(AFFILIATE_SYSTEM_PROMPT).toContain("Doll Face");
    expect(AFFILIATE_SYSTEM_PROMPT).toContain("Butter Cup");
    expect(clampLoopCap("1")).toBe(5);
    expect(clampLoopCap("9")).toBe(8);
    expect(clampLoopCap("6")).toBe(6);
  });

  it("proposes a card and does not send a chat", async () => {
    const fixture = env({
      creators: [creator({ recordId: "c1", nama: "Rina", tglTerima: "2026-11-26T02:00:00.000Z", skuSampel: "DOLL-FACE", tiktokOpenId: "open-rina" })],
    });
    const result = await runAffiliateAgent(fixture.deps);
    expect(result.proposed).toBe(1);
    expect(fixture.chats).toHaveLength(0);
    expect(fixture.cards).toHaveLength(1);
    const row = (await fixture.audit.list()).find((item) => item.actionType === "followup_message");
    expect(row?.status).toBe("Menunggu");
  });

  it("does not let the model pick Stop or Scale", async () => {
    const fixture = env({
      creators: [
        creator({
          recordId: "c-stop",
          nama: "Peachy",
          tglTerima: received,
          gmv: 4_000,
          biayaSampel: 10_000,
          skuSampel: "PEACHY",
          followupH3: "Terkirim",
          followupH7: "Terkirim",
        }),
      ],
      llm: {
        async complete() {
          return { text: "Saya putuskan Scale rasio 99", promptTokens: 1, completionTokens: 1 };
        },
      },
    });
    await runAffiliateAgent(fixture.deps);
    const row = (await fixture.audit.list()).find((item) => item.status === "Menunggu");
    expect(row?.actionType).toBe("stop_creator");
    const card = JSON.stringify(fixture.cards[0]);
    expect(card).toContain("Keputusan kode: Stop, rasio 0.4");
    expect(card).toContain("Kalkulator: Stop");
    expect((await fixture.creators.getById("c-stop"))?.treatment).toBe("Belum");
    expect(fixture.chats).toHaveLength(0);

    const approved = await handleDecision(fixture.service, {
      requestId: row!.requestId,
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-stop",
    });
    expect(approved.toastType).toBe("success");
    expect((await fixture.creators.getById("c-stop"))?.treatment).toBe("Stop");
    expect(fixture.chats).toHaveLength(0);
  });

  it("stops the run when the token budget is exceeded and alerts once", async () => {
    const fixture = env({
      budget: 5,
      creators: [
        creator({ recordId: "a", nama: "Rina", tglTerima: "2026-11-26T02:00:00.000Z" }),
        creator({ recordId: "b", nama: "Maya", tglTerima: "2026-11-26T02:00:00.000Z" }),
      ],
      llm: {
        async complete() {
          return { text: "halo", promptTokens: 10, completionTokens: 0 };
        },
      },
    });
    const first = await runAffiliateAgent(fixture.deps);
    expect(first.halted).toBe("budget");
    expect(first.proposed).toBe(1);
    expect(fixture.cards).toHaveLength(1);
    expect(fixture.alerts).toHaveLength(1);
    expect(fixture.alerts[0]).toContain("batas token harian");
    const second = await runAffiliateAgent(fixture.deps);
    expect(second.halted).toBe("budget");
    expect(second.proposed).toBe(0);
    expect(fixture.alerts).toHaveLength(1);
    expect(fixture.chats).toHaveLength(0);
  });

  it("halts a task at the loop cap before proposing", async () => {
    const fixture = env({
      loopCap: 2,
      creators: [creator({ recordId: "c1", nama: "Rina", tglTerima: "2026-11-26T02:00:00.000Z" })],
    });
    const result = await runAffiliateAgent(fixture.deps);
    expect(result.proposed).toBe(0);
    expect(fixture.cards).toHaveLength(0);
    const guard = (await fixture.audit.list()).find((item) => item.actionText.includes("loop cap"));
    expect(guard?.status).toBe("Error");
  });

  it("records a tool timeout and does not send", async () => {
    const fixture = env({
      timeoutMs: 20,
      creators: [creator({ recordId: "c1", nama: "Rina", tglTerima: "2026-11-26T02:00:00.000Z" })],
      llm: {
        complete: () => new Promise(() => undefined),
      },
    });
    const result = await runAffiliateAgent(fixture.deps);
    expect(result.proposed).toBe(0);
    expect(fixture.cards).toHaveLength(0);
    expect(fixture.chats).toHaveLength(0);
    const guard = (await fixture.audit.list()).find((item) => item.logError.includes("timeout"));
    expect(guard).toBeTruthy();
  });

  it("does not queue follow-ups past the daily send cap", async () => {
    const fixture = env({
      cap: 1,
      creators: [
        creator({ recordId: "a", nama: "Rina", tglTerima: "2026-11-26T02:00:00.000Z" }),
        creator({ recordId: "b", nama: "Maya", tglTerima: "2026-11-26T02:00:00.000Z" }),
      ],
    });
    await runAffiliateAgent(fixture.deps);
    const cards = (await fixture.audit.list()).filter((item) => item.actionType === "followup_message");
    expect(cards).toHaveLength(1);
  });

  it("warns on a Hero sample from the stock table, not from the model", async () => {
    const fixture = env({
      creators: [
        creator({
          recordId: "c1",
          nama: "Rina",
          statusReachout: "Deal",
          jenisDeal: "Live",
          skuSampel: "DOLL-FACE",
          statusApprove: "Belum",
        }),
      ],
      llm: {
        async complete() {
          throw new Error("model tidak boleh dipanggil untuk kirim sampel");
        },
      },
    });
    await runAffiliateAgent(fixture.deps);
    expect(JSON.stringify(fixture.cards[0])).toContain("PERINGATAN STOK");
    expect((await fixture.audit.list()).some((item) => item.actionType === "sample_send")).toBe(true);
  });
});
