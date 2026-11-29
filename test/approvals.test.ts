import { describe, expect, it } from "vitest";
import { handleDecision, propose, proposeOverdue, type ServiceDeps } from "../src/affiliate/service";
import { handleLarkCallback } from "../src/lark/callback";
import { BUTTON_APPROVE, BUTTON_EDIT, BUTTON_REJECT } from "../src/lark/cards";
import { larkSignature } from "../src/lark/signature";
import { blankCreator, createMemoryStores } from "../src/memory-store";
import { createMemoryState } from "../src/state";
import type { SkuRow } from "../src/domain";

const now = new Date("2026-11-29T04:00:00.000Z");
const received = "2026-11-15T02:00:00.000Z";

function hero(partial?: Partial<SkuRow>): SkuRow {
  return {
    recordId: "sku-doll",
    sku: "DOLL-FACE",
    namaVarian: "Doll Face",
    level: "Hero",
    hpp: 9000,
    stokReady: 4,
    das: 2,
    das14: 2,
    das30: 2,
    leadTimeHari: 7,
    batasStok95: 30,
    statusPo: "Tidak Ada",
    catatan: "",
    ...partial,
  };
}

function harness(options?: { cap?: number; stopped?: boolean }) {
  const stores = createMemoryStores({
    skus: [hero()],
    creators: [
      blankCreator({
        recordId: "crea-1",
        nama: "Rina",
        platformId: "rina",
        tiktokOpenId: "open-rina",
        skuSampel: "DOLL-FACE",
        tglTerima: received,
        gmv: 40_000,
        biayaSampel: 10_000,
        statusVideo: "Belum Tayang",
      }),
    ],
  });
  const state = createMemoryState(options?.stopped ? { stopped: true, stoppedAt: now.toISOString(), stoppedBy: "test" } : {});
  const cards: unknown[] = [];
  const chats: { creatorOpenId: string; text: string }[] = [];
  const service: ServiceDeps = {
    ...stores,
    state,
    affiliateChatConfigured: true,
    dailySendCap: options?.cap ?? 20,
    now: () => now,
    roleFor: (openId) => {
      if (openId === "ou_s") return "affiliate_specialist";
      if (openId === "ou_m") return "manager";
      if (openId === "ou_o") return "owner";
      return null;
    },
    sendCard: async (card) => {
      cards.push(card);
      return { messageId: `card-${cards.length}` };
    },
    chat: {
      async sendText(input) {
        chats.push(input);
        return { messageId: `msg-${chats.length}` };
      },
    },
    inFlight: new Set<string>(),
  };
  return { ...stores, state, cards, chats, service };
}

describe("approval gating", () => {
  it("does not send a chat without an approval record", async () => {
    const env = harness();
    const result = await handleDecision(env.service, {
      requestId: "missing",
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-missing",
    });
    expect(result.toastType).toBe("error");
    expect(env.chats).toHaveLength(0);
  });

  it("sends the approved follow-up draft and ignores edit or reject", async () => {
    const env = harness();
    const creator = (await env.creators.list())[0]!;
    creator.tglTerima = "2026-11-26T02:00:00.000Z";
    await env.creators.update(creator.recordId, { tglTerima: creator.tglTerima, gmv: 0, biayaSampel: 10_000 });

    const scan = await proposeOverdue(env.service);
    expect(scan.proposed).toBe(1);
    expect(env.chats).toHaveLength(0);
    const card = JSON.stringify(env.cards[0]);
    expect(card).toContain(BUTTON_APPROVE);
    expect(card).toContain(BUTTON_EDIT);
    expect(card).toContain(BUTTON_REJECT);

    const pending = (await env.audit.list())[0]!;
    const edited = await handleDecision(env.service, {
      requestId: pending.requestId,
      decision: "edit",
      openId: "ou_s",
      eventId: "evt-edit",
    });
    expect(edited.toast).toMatch(/revisi/);
    expect(env.chats).toHaveLength(0);

    await proposeOverdue(env.service);
    const second = (await env.audit.list()).find((row) => row.status === "Menunggu");
    expect(second).toBeUndefined();
  });

  it("sends only after approve, once, and blocks a second send at the daily cap", async () => {
    const env = harness({ cap: 1 });
    const creator = (await env.creators.list())[0]!;
    await env.creators.update(creator.recordId, { tglTerima: "2026-11-26T02:00:00.000Z" });
    const proposed = await propose(env.service, {
      actionType: "followup_message",
      creatorId: creator.recordId,
      draft: "draf yang disetujui",
      requestId: "followup:crea-1:h3",
    });
    expect(proposed.skipped).toBe(false);

    const approved = await handleDecision(env.service, {
      requestId: "followup:crea-1:h3",
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-ok",
    });
    expect(approved.toastType).toBe("success");
    expect(env.chats).toEqual([{ creatorOpenId: "open-rina", text: "draf yang disetujui" }]);

    const again = await handleDecision(env.service, {
      requestId: "followup:crea-1:h3",
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-again",
    });
    expect(again.toast).toMatch(/sudah dieksekusi/);
    expect(env.chats).toHaveLength(1);

    await env.creators.update(creator.recordId, { followupH7: "Belum", tglTerima: "2026-11-20T02:00:00.000Z" });
    await propose(env.service, {
      actionType: "followup_message",
      creatorId: creator.recordId,
      draft: "jangan kirim",
      requestId: "followup:crea-1:h7",
    });
    const capped = await handleDecision(env.service, {
      requestId: "followup:crea-1:h7",
      decision: "approve",
      openId: "ou_o",
      eventId: "evt-cap",
    });
    expect(capped.toast).toMatch(/batas kirim harian/);
    expect(env.chats).toHaveLength(1);
  });

  it("lets a specialist approve a sample without chatting, and blocks them from scaling", async () => {
    const env = harness();
    const creator = (await env.creators.list())[0]!;
    await propose(env.service, { actionType: "sample_send", creatorId: creator.recordId });
    const card = JSON.stringify(env.cards[0]);
    expect(card).toContain("PERINGATAN STOK");
    const requestId = (await env.audit.list())[0]!.requestId;
    const approved = await handleDecision(env.service, {
      requestId,
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-sample",
    });
    expect(approved.toastType).toBe("success");
    expect(env.chats).toHaveLength(0);
    expect((await env.creators.getById(creator.recordId))?.statusApprove).toBe("Disetujui");

    await propose(env.service, { actionType: "special_commission", creatorId: creator.recordId, draft: "komisi 15%" });
    const scalingId = (await env.audit.list()).find((row) => row.actionType === "special_commission")!.requestId;
    const denied = await handleDecision(env.service, {
      requestId: scalingId,
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-scale-deny",
    });
    expect(denied.toast).toMatch(/Manager atau Owner/);
    expect((await env.audit.getByRequestId(scalingId))?.status).toBe("Menunggu");

    const allowed = await handleDecision(env.service, {
      requestId: scalingId,
      decision: "approve",
      openId: "ou_m",
      eventId: "evt-scale-ok",
    });
    expect(allowed.toastType).toBe("success");
    expect((await env.creators.getById(creator.recordId))?.treatment).toBe("Scale");
    expect(env.chats).toHaveLength(0);
  });

  it("does not execute scaling when the calculator is not Scale", async () => {
    const env = harness();
    const creator = (await env.creators.list())[0]!;
    await env.creators.update(creator.recordId, { gmv: 20_000, biayaSampel: 10_000 });
    await propose(env.service, { actionType: "reward_challenge", creatorId: creator.recordId, draft: "reward" });
    const requestId = (await env.audit.list())[0]!.requestId;
    const blocked = await handleDecision(env.service, {
      requestId,
      decision: "approve",
      openId: "ou_o",
      eventId: "evt-monitor",
    });
    expect(blocked.toast).toMatch(/Monitor/);
    expect((await env.creators.getById(creator.recordId))?.treatment).toBe("Belum");
  });

  it("does not send again when a follow-up already started", async () => {
    const env = harness();
    const creator = (await env.creators.list())[0]!;
    await propose(env.service, {
      actionType: "followup_message",
      creatorId: creator.recordId,
      draft: "sekali saja",
      requestId: "followup:crea-1:h7",
    });
    await env.audit.update("followup:crea-1:h7", { result: "mulai-kirim:evt-old" });
    const stuck = await handleDecision(env.service, {
      requestId: "followup:crea-1:h7",
      decision: "approve",
      openId: "ou_s",
      eventId: "evt-retry",
    });
    expect(stuck.toast).toMatch(/kirim tertahan/);
    expect(env.chats).toHaveLength(0);
  });

  it("refuses execution while the kill switch is on", async () => {
    const env = harness();
    const creator = (await env.creators.list())[0]!;
    await propose(env.service, {
      actionType: "followup_message",
      creatorId: creator.recordId,
      draft: "halo",
      requestId: "followup:crea-1:h3",
    });
    await env.state.stop("ou_o", now);
    const stopped = await handleDecision(env.service, {
      requestId: "followup:crea-1:h3",
      decision: "approve",
      openId: "ou_o",
      eventId: "evt-stop",
    });
    expect(stopped.toast).toMatch(/berhenti/);
    expect(env.chats).toHaveLength(0);
    await expect(
      propose(env.service, { actionType: "sample_send", creatorId: creator.recordId }),
    ).rejects.toThrow(/stop-agent/);
  });

  it("verifies the Lark signature before accepting a click", async () => {
    const env = harness();
    const creator = (await env.creators.list())[0]!;
    await propose(env.service, { actionType: "sample_send", creatorId: creator.recordId, requestId: "req-card" });
    const body = JSON.stringify({
      schema: "2.0",
      header: { event_id: "evt-sig", token: "verify-me", event_type: "card.action.trigger" },
      event: {
        operator: { open_id: "ou_s" },
        action: { tag: "button", value: { decision: "reject", request_id: "req-card", action_type: "sample_send" } },
      },
    });
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const denied = await handleLarkCallback(
      {
        verificationToken: "verify-me",
        encryptKey: "encrypt-key",
        now: () => now,
        service: env.service,
        state: env.state,
        audit: env.audit,
        roleFor: env.service.roleFor,
        reply: async () => undefined,
      },
      body,
      { timestamp, nonce: "n", signature: "deadbeef" },
    );
    expect(denied.status).toBe(401);
    expect((await env.audit.getByRequestId("req-card"))?.status).toBe("Menunggu");

    const signature = larkSignature(timestamp, "n", "encrypt-key", body);
    const accepted = await handleLarkCallback(
      {
        verificationToken: "verify-me",
        encryptKey: "encrypt-key",
        now: () => now,
        service: env.service,
        state: env.state,
        audit: env.audit,
        roleFor: env.service.roleFor,
        reply: async () => undefined,
      },
      body,
      { timestamp, nonce: "n", signature },
    );
    expect(accepted.status).toBe(200);
    expect((await env.audit.getByRequestId("req-card"))?.status).toBe("Tolak");
    expect(env.chats).toHaveLength(0);
  });
});
