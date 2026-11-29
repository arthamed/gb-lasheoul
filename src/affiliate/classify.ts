import type { ActionType, CreatorRow } from "../domain";
import { classifyOverdue, evaluateStopScale, videoPosted, type OverdueSlot, type StopScaleResult } from "./rules";

export type CreatorStatus =
  | "awaiting_reply"
  | "deal_live"
  | "deal_content"
  | "sample_shipped"
  | "sample_received"
  | "overdue_h3"
  | "overdue_h7"
  | "posted"
  | "stop"
  | "monitor"
  | "scale"
  | "prospect"
  | "idle";

export interface Classification {
  status: CreatorStatus;
  action: ActionType | null;
  followupSlot?: OverdueSlot;
  /** True when the model may word a draft. It does not choose this flag. */
  needsWording: boolean;
  videoPosted: boolean;
  stopScale: StopScaleResult | null;
}

/**
 * Next status for one creator. Dates, ratios, and the verdict come from the
 * same functions as the approval webhook. No model output is read here.
 */
export function classifyCreator(creator: CreatorRow, asOf: Date): Classification {
  const posted = videoPosted(creator);
  const receivedAt = creator.tglTerima ? new Date(creator.tglTerima) : null;
  const followupPending = creator.followupH3 === "Menunggu Approve" || creator.followupH7 === "Menunggu Approve";
  const overdue = classifyOverdue({
    sampleReceivedAt: receivedAt,
    videoPosted: posted,
    asOf,
    followupH3: creator.followupH3,
    followupH7: creator.followupH7,
  });
  const stopScale =
    receivedAt && creator.gmv != null && creator.biayaSampel != null
      ? evaluateStopScale({
          gmv: creator.gmv,
          sampleCost: creator.biayaSampel,
          sampleReceivedAt: receivedAt,
          asOf,
        })
      : null;

  const base = { videoPosted: posted, stopScale };

  if (!posted && (overdue === "h7" || (followupPending && creator.followupH7 === "Menunggu Approve"))) {
    return {
      ...base,
      status: "overdue_h7",
      action: overdue === "h7" ? "followup_message" : null,
      followupSlot: "h7",
      needsWording: overdue === "h7",
    };
  }
  if (!posted && (overdue === "h3" || (followupPending && creator.followupH3 === "Menunggu Approve"))) {
    return {
      ...base,
      status: "overdue_h3",
      action: overdue === "h3" ? "followup_message" : null,
      followupSlot: "h3",
      needsWording: overdue === "h3",
    };
  }
  if (stopScale?.treatment === "Stop") {
    return { ...base, status: "stop", action: "stop_creator", needsWording: true };
  }
  if (stopScale?.treatment === "Scale") {
    return { ...base, status: "scale", action: "special_commission", needsWording: true };
  }
  if (stopScale?.treatment === "Monitor") {
    return { ...base, status: "monitor", action: null, needsWording: false };
  }
  if (posted) {
    return { ...base, status: "posted", action: null, needsWording: false };
  }
  if (receivedAt) {
    return { ...base, status: "sample_received", action: null, needsWording: false };
  }
  if (creator.resi.trim()) {
    return { ...base, status: "sample_shipped", action: null, needsWording: false };
  }
  if (
    (creator.jenisDeal === "Live" || creator.jenisDeal === "Content") &&
    creator.statusReachout !== "Ditolak"
  ) {
    const open = creator.statusApprove === "Belum" || creator.statusApprove === "";
    return {
      ...base,
      status: creator.jenisDeal === "Live" ? "deal_live" : "deal_content",
      action: open ? "sample_send" : null,
      needsWording: false,
    };
  }
  if (creator.statusReachout === "Dikirim" || creator.statusReachout === "Tidak Respon") {
    return { ...base, status: "awaiting_reply", action: "followup_message", needsWording: true };
  }
  if (creator.statusReachout === "Prospek") {
    return { ...base, status: "prospect", action: "reachout_message", needsWording: true };
  }
  return { ...base, status: "idle", action: null, needsWording: false };
}
