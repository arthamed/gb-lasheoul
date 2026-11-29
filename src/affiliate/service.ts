import { randomUUID } from "node:crypto";
import { AGENT_NAME, isOutboundMessage, isScalingAction, type ActionType, type AuditStore, type CreatorStore, type SkuStore } from "../domain";
import type { StateStore } from "../state";
import { jakartaDayStart } from "../time";
import { approvalCard, closedCard, type CardDecision } from "../lark/cards";
import { assertCanApprove, RoleDenied, type Role } from "../lark/roles";
import type { SellerChatClient } from "../tiktok/chat";
import {
  evaluateStopScale,
  followupDraft,
  overdueCreators,
  stockWarningFor,
  type OverdueSlot,
} from "./rules";

export class AgentStopped extends Error {
  constructor() {
    super("agent dihentikan lewat /stop-agent");
    this.name = "AgentStopped";
  }
}

export interface ApprovalPayload {
  creatorId: string;
  actionType: ActionType;
  draft: string;
  sku?: string;
  warning?: string;
  followupSlot?: OverdueSlot;
}

export interface ServiceDeps {
  skus: SkuStore;
  creators: CreatorStore;
  audit: AuditStore;
  state: StateStore;
  chat: SellerChatClient;
  sendCard: (card: unknown) => Promise<{ messageId: string }>;
  affiliateChatConfigured: boolean;
  now: () => Date;
  dailySendCap: number;
  roleFor: (openId: string) => Role | null;
  inFlight?: Set<string>;
  outreach?: { send(input: { platformId: string; text: string }): Promise<{ messageId: string }> };
}

const TITLES: Record<string, string> = {
  sample_send: "Approval kirim sampel",
  followup_message: "Approval follow-up creator",
  special_commission: "Approval komisi khusus",
  reward_challenge: "Approval reward / challenge",
  exclusive_collab: "Approval kolaborasi eksklusif",
  extra_sample: "Approval sampel tambahan",
  stop_creator: "Approval Stop creator",
  reachout_message: "Approval reachout prospek",
};

export async function propose(
  deps: ServiceDeps,
  input: {
    actionType: ActionType;
    creatorId: string;
    draft?: string;
    requestId?: string;
  },
): Promise<{ requestId: string; skipped: boolean }> {
  await assertRunning(deps);
  if (!deps.affiliateChatConfigured) {
    throw new Error("LARK_CHAT_OPS_AFFILIATE kosong. Kartu approval tidak dikirim.");
  }
  const creator = await deps.creators.getById(input.creatorId);
  if (!creator) throw new Error(`creator tidak ada: ${input.creatorId}`);

  const requestId = input.requestId ?? `req_${randomUUID()}`;
  const existing = await deps.audit.getByRequestId(requestId);
  if (existing && existing.status !== "Error") return { requestId, skipped: true };

  let draft = input.draft?.trim() ?? "";
  let warning = "";
  let followupSlot: OverdueSlot | undefined;
  const sku = creator.skuSampel ? await deps.skus.getBySku(creator.skuSampel) : null;

  if (input.actionType === "sample_send" || input.actionType === "extra_sample") {
    const stock = stockWarningFor(sku);
    if (stock) {
      warning = `PERINGATAN STOK: ${stock.namaVarian} (${stock.sku}) ${stock.reason}. Stok ready ${stock.stokReady ?? "-"}, batas ${stock.batasStok95 ?? "-"}.`;
    }
  }

  if (input.actionType === "followup_message") {
    const slot = overdueCreators([creator], deps.now())[0]?.slot;
    followupSlot = slot;
    if (!draft) {
      draft = followupDraft(creator, slot ?? "h7");
    }
  }

  if (!draft) {
    draft = `${TITLES[input.actionType] ?? input.actionType} untuk ${creator.nama}, SKU ${creator.skuSampel || "-"}.`;
  }

  let calculator = "";
  if (
    (isScalingAction(input.actionType) || input.actionType === "stop_creator") &&
    creator.tglTerima &&
    creator.gmv != null &&
    creator.biayaSampel != null
  ) {
    const decision = evaluateStopScale({
      gmv: creator.gmv,
      sampleCost: creator.biayaSampel,
      sampleReceivedAt: new Date(creator.tglTerima),
      asOf: deps.now(),
    });
    calculator = `Kalkulator: ${decision.treatment} (rasio ${decision.ratio ?? "-"}, ${decision.reason}). Scaling hanya dieksekusi jika hasilnya Scale.`;
  }

  const payload: ApprovalPayload = {
    creatorId: creator.recordId,
    actionType: input.actionType,
    draft,
    ...(creator.skuSampel ? { sku: creator.skuSampel } : {}),
    ...(warning ? { warning } : {}),
    ...(followupSlot ? { followupSlot } : {}),
  };

  const lines = [
    `**Creator:** ${creator.nama}`,
    `**Aksi:** ${input.actionType}`,
    creator.skuSampel ? `**SKU:** ${creator.skuSampel}` : "",
    warning,
    calculator,
    "",
    "**Draf yang akan dikirim / dicatat**",
    draft,
  ].filter(Boolean);

  const entry = {
    requestId,
    timestamp: deps.now().toISOString(),
    agent: AGENT_NAME,
    actionText: `${TITLES[input.actionType] ?? input.actionType} — ${creator.nama}`,
    actionType: input.actionType,
    status: "Menunggu" as const,
    payload: JSON.stringify(payload),
    logError: "",
    result: "",
    eventId: "",
  };
  if (existing) await deps.audit.update(requestId, entry);
  else await deps.audit.create(entry);

  if (input.actionType === "followup_message" && followupSlot) {
    await deps.creators.update(creator.recordId, followupSlot === "h3" ? { followupH3: "Menunggu Approve" } : { followupH7: "Menunggu Approve" });
  }
  if (input.actionType === "sample_send") {
    await deps.creators.update(creator.recordId, { statusApprove: "Menunggu" });
  }

  await deps.sendCard(
    approvalCard({
      title: TITLES[input.actionType] ?? "Approval Affiliate",
      markdown: lines.join("\n"),
      requestId,
      actionType: input.actionType,
    }),
  );

  return { requestId, skipped: false };
}

export async function handleDecision(
  deps: ServiceDeps,
  input: { requestId: string; decision: CardDecision; openId: string; eventId: string },
): Promise<{ toastType: "success" | "info" | "error" | "warning"; toast: string; card?: unknown }> {
  const inFlight = deps.inFlight ?? new Set<string>();
  if (input.eventId && inFlight.has(input.eventId)) {
    return { toastType: "info", toast: "sedang diproses" };
  }
  if (input.eventId) inFlight.add(input.eventId);
  try {
    return await decide(deps, input);
  } finally {
    if (input.eventId) inFlight.delete(input.eventId);
  }
}

async function decide(
  deps: ServiceDeps,
  input: { requestId: string; decision: CardDecision; openId: string; eventId: string },
): Promise<{ toastType: "success" | "info" | "error" | "warning"; toast: string; card?: unknown }> {
  const row = await deps.audit.getByRequestId(input.requestId);
  if (!row) {
    return { toastType: "error", toast: "tidak ada catatan approval untuk kartu ini" };
  }
  if (row.eventId && row.eventId === input.eventId && row.status !== "Menunggu") {
    return { toastType: "info", toast: "klik ini sudah diproses" };
  }
  if (row.status === "Dieksekusi") {
    return { toastType: "info", toast: "sudah dieksekusi", card: closedCard(row.result || "Sudah dieksekusi.", "green") };
  }
  if (row.status === "Revisi" || row.status === "Tolak") {
    return { toastType: "info", toast: `status sudah ${row.status}` };
  }

  const payload = parsePayload(row.payload);
  if (!payload) return { toastType: "error", toast: "payload approval rusak" };

  try {
    assertCanApprove(deps.roleFor(input.openId), payload.actionType);
  } catch (error) {
    if (error instanceof RoleDenied) {
      return { toastType: "error", toast: error.message };
    }
    throw error;
  }

  const pic = input.openId;
  if (input.decision === "edit") {
    await deps.audit.update(row.requestId, {
      status: "Revisi",
      timestamp: deps.now().toISOString(),
      openId: pic,
      pic,
      eventId: input.eventId,
      result: "Draf ditandai revisi. Edit catatan di Lark Base, lalu ajukan kartu baru.",
    });
    return {
      toastType: "warning",
      toast: "draf ditandai revisi, tidak ada yang dikirim",
      card: closedCard("Revisi. Tidak ada pesan atau sampel yang dieksekusi.", "grey"),
    };
  }
  if (input.decision === "reject") {
    await deps.audit.update(row.requestId, {
      status: "Tolak",
      timestamp: deps.now().toISOString(),
      openId: pic,
      pic,
      eventId: input.eventId,
      result: "Ditolak dari kartu Lark.",
    });
    if (payload.actionType === "followup_message" && payload.followupSlot) {
      await deps.creators.update(
        payload.creatorId,
        payload.followupSlot === "h3" ? { followupH3: "Ditolak" } : { followupH7: "Ditolak" },
      );
    }
    if (payload.actionType === "sample_send") {
      await deps.creators.update(payload.creatorId, { statusApprove: "Ditolak" });
    }
    return {
      toastType: "info",
      toast: "ditolak, tidak ada yang dikirim",
      card: closedCard("Ditolak / eskalasi. Tidak ada pesan yang dikirim.", "red"),
    };
  }

  const state = await deps.state.read();
  if (state.stopped) {
    return { toastType: "error", toast: "agent sedang berhenti. Tidak ada yang dieksekusi." };
  }

  if (payload.actionType === "followup_message" && row.result.startsWith("mulai-kirim:")) {
    return {
      toastType: "error",
      toast: "kirim tertahan. Cek TikTok sebelum mengulang, pesan mungkin sudah terkirim.",
    };
  }

  let result: string;
  try {
    if (payload.actionType === "followup_message") {
      await deps.audit.update(row.requestId, {
        result: `mulai-kirim:${input.eventId}`,
        eventId: input.eventId,
      });
    }
    result = await execute(deps, payload, pic);
  } catch (error) {
    const message = error instanceof Error ? error.message : "eksekusi gagal";
    await deps.audit.update(row.requestId, {
      status: "Error",
      timestamp: deps.now().toISOString(),
      openId: pic,
      pic,
      eventId: input.eventId,
      result: "",
      logError: message,
    });
    return { toastType: "error", toast: message };
  }

  await deps.audit.update(row.requestId, {
    status: "Dieksekusi",
    timestamp: deps.now().toISOString(),
    openId: pic,
    pic,
    eventId: input.eventId,
    result,
    logError: "",
  });
  return {
    toastType: "success",
    toast: "disetujui dan dieksekusi",
    card: closedCard(result, "green"),
  };
}

async function execute(deps: ServiceDeps, payload: ApprovalPayload, pic: string): Promise<string> {
  if (payload.actionType === "followup_message") {
    await assertUnderCap(deps);
    const creator = await deps.creators.getById(payload.creatorId);
    if (!creator) throw new Error("creator tidak ada");
    if (!creator.tiktokOpenId) throw new Error("TikTok Open ID kosong, pesan tidak dikirim");
    const sent = await deps.chat.sendText({ creatorOpenId: creator.tiktokOpenId, text: payload.draft });
    if (payload.followupSlot === "h3") await deps.creators.update(creator.recordId, { followupH3: "Terkirim" });
    if (payload.followupSlot === "h7") await deps.creators.update(creator.recordId, { followupH7: "Terkirim" });
    return `Pesan TikTok terkirim setelah approval ${pic}. message_id=${sent.messageId}`;
  }

  if (payload.actionType === "reachout_message") {
    await assertUnderCap(deps);
    const creator = await deps.creators.getById(payload.creatorId);
    if (!creator) throw new Error("creator tidak ada");
    if (!creator.platformId) throw new Error("ID Platform kosong, reachout tidak dikirim");
    if (!deps.outreach) throw new Error("Kaloboost sender tidak terpasang");
    const sent = await deps.outreach.send({ platformId: creator.platformId, text: payload.draft });
    await deps.creators.update(creator.recordId, { statusReachout: "Dikirim" });
    return `Reachout Kaloboost terkirim setelah approval ${pic}. message_id=${sent.messageId}. Tidak lewat chat TikTok.`;
  }

  if (payload.actionType === "sample_send") {
    await deps.creators.update(payload.creatorId, { statusApprove: "Disetujui" });
    return `Kirim sampel disetujui oleh ${pic}. Status Approve = Disetujui. Pengiriman fisik tetap dicatat lewat resi, tidak ada chat yang dikirim.`;
  }

  if (payload.actionType === "stop_creator") {
    const creator = await deps.creators.getById(payload.creatorId);
    if (!creator?.tglTerima || creator.gmv == null || creator.biayaSampel == null) {
      throw new Error("data kalkulator tidak lengkap. Stop tidak dicatat.");
    }
    const decision = evaluateStopScale({
      gmv: creator.gmv,
      sampleCost: creator.biayaSampel,
      sampleReceivedAt: new Date(creator.tglTerima),
      asOf: deps.now(),
    });
    if (decision.treatment !== "Stop") {
      throw new Error(`kalkulator = ${decision.treatment} (${decision.reason}). Stop tidak dicatat.`);
    }
    await deps.creators.update(creator.recordId, { treatment: "Stop", rasio: decision.ratio });
    return `Stop dicatat untuk ${creator.nama}. Rasio ${decision.ratio}. Tidak ada chat.`;
  }

  if (isScalingAction(payload.actionType)) {
    const creator = await deps.creators.getById(payload.creatorId);
    if (!creator?.tglTerima || creator.gmv == null || creator.biayaSampel == null) {
      throw new Error("GMV, biaya sampel, atau tanggal terima kosong. Scaling tidak dieksekusi.");
    }
    const decision = evaluateStopScale({
      gmv: creator.gmv,
      sampleCost: creator.biayaSampel,
      sampleReceivedAt: new Date(creator.tglTerima),
      asOf: deps.now(),
    });
    if (decision.treatment !== "Scale") {
      throw new Error(`kalkulator = ${decision.treatment} (${decision.reason}). Scaling tidak dieksekusi.`);
    }
    await deps.creators.update(creator.recordId, {
      treatment: "Scale",
      rasio: decision.ratio,
    });
    return `Scaling ${payload.actionType} dicatat untuk ${creator.nama}. Rasio ${decision.ratio}. Perubahan komisi di Seller Center belum terhubung ke API.`;
  }

  throw new Error(`aksi tidak didukung: ${payload.actionType}`);
}

async function assertUnderCap(deps: ServiceDeps): Promise<void> {
  const start = jakartaDayStart(deps.now()).getTime();
  const rows = await deps.audit.list();
  const sent = rows.filter(
    (row) =>
      isOutboundMessage(row.actionType) &&
      row.status === "Dieksekusi" &&
      Date.parse(row.timestamp) >= start,
  ).length;
  if (sent >= deps.dailySendCap) {
    throw new Error(`batas kirim harian tercapai (${deps.dailySendCap})`);
  }
}

async function assertRunning(deps: ServiceDeps): Promise<void> {
  const state = await deps.state.read();
  if (state.stopped) throw new AgentStopped();
}

function parsePayload(raw: string): ApprovalPayload | null {
  try {
    const value = JSON.parse(raw) as ApprovalPayload;
    if (!value || typeof value.creatorId !== "string" || typeof value.actionType !== "string") return null;
    if (typeof value.draft !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export async function proposeOverdue(deps: ServiceDeps): Promise<{ proposed: number; skipped: number }> {
  await assertRunning(deps);
  const due = overdueCreators(await deps.creators.list(), deps.now());
  let proposed = 0;
  let skipped = 0;
  for (const item of due) {
    const requestId = `followup:${item.creator.recordId}:${item.slot}`;
    const result = await propose(deps, {
      actionType: "followup_message",
      creatorId: item.creator.recordId,
      draft: item.draft,
      requestId,
    });
    if (result.skipped) skipped += 1;
    else proposed += 1;
  }
  return { proposed, skipped };
}
