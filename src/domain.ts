export type SkuLevel = "Hero" | "Second";

export interface SkuRow {
  recordId: string;
  sku: string;
  namaVarian: string;
  level: SkuLevel;
  hpp: number | null;
  stokReady: number | null;
  das: number | null;
  das14: number | null;
  das30: number | null;
  leadTimeHari: number;
  batasStok95: number | null;
  statusPo: string | null;
  catatan: string;
}

export interface SkuSyncPatch {
  sku: string;
  stokReady: number;
  syncedAt: Date;
  das?: number;
  das14?: number;
  das30?: number;
}

export interface CreatorRow {
  recordId: string;
  nama: string;
  platformId: string;
  tiktokOpenId: string;
  kontak: string;
  tier: string;
  statusReachout: string;
  jenisDeal: string;
  skuSampel: string;
  statusApprove: string;
  resi: string;
  tglTerima: string | null;
  deadlineKonten: string | null;
  statusVideo: string;
  linkVideo: string;
  views: number | null;
  gmv: number | null;
  biayaSampel: number | null;
  treatment: string;
  rasio: number | null;
  followupH3: string;
  followupH7: string;
}

export type ActionType =
  | "sample_send"
  | "followup_message"
  | "special_commission"
  | "reward_challenge"
  | "exclusive_collab"
  | "extra_sample"
  | "stop_creator"
  | "reachout_message"
  | "sync_job"
  | "guardrail";

export type AuditStatus = "Menunggu" | "Revisi" | "Tolak" | "Dieksekusi" | "Error";

export interface AuditRow {
  recordId: string;
  requestId: string;
  timestamp: string;
  agent: string;
  actionText: string;
  actionType: ActionType;
  status: AuditStatus;
  pic: string;
  openId: string;
  payload: string;
  logError: string;
  result: string;
  eventId: string;
}

export interface NewAudit {
  requestId: string;
  timestamp: string;
  agent: string;
  actionText: string;
  actionType: ActionType;
  status: AuditStatus;
  pic?: string;
  openId?: string;
  payload?: string;
  logError?: string;
  result?: string;
  eventId?: string;
}

export interface SkuStore {
  list(): Promise<SkuRow[]>;
  getBySku(sku: string): Promise<SkuRow | null>;
  upsertSync(patch: SkuSyncPatch): Promise<"created" | "updated">;
  seed(row: SkuSeedWrite): Promise<"created" | "skipped">;
}

export interface SkuSeedWrite {
  sku: string;
  namaVarian: string;
  level: SkuLevel;
  hpp: number | null;
  batasStok95: number | null;
  leadTimeHari: number;
  catatan: string;
}

export interface CreatorStore {
  list(): Promise<CreatorRow[]>;
  getById(id: string): Promise<CreatorRow | null>;
  update(id: string, patch: Partial<CreatorRow>): Promise<void>;
  applyKalodata(
    platformId: string,
    patch: { statusVideo?: string; linkVideo?: string; views?: number; gmv?: number; syncedAt: Date },
  ): Promise<number>;
  insertProspect(row: ProspectInsert): Promise<"created" | "duplicate">;
  applyReply(platformId: string, statusReachout: string): Promise<boolean>;
}

export interface ProspectInsert {
  nama: string;
  platformId: string;
  gmv: number | null;
  tier: string;
}

export interface AuditStore {
  create(entry: NewAudit): Promise<AuditRow>;
  update(requestId: string, patch: Partial<AuditRow>): Promise<AuditRow>;
  getByRequestId(requestId: string): Promise<AuditRow | null>;
  list(): Promise<AuditRow[]>;
}

export const AGENT_NAME = "Affiliate & KOL Agent";

export const SCALING_ACTIONS: readonly ActionType[] = [
  "special_commission",
  "reward_challenge",
  "exclusive_collab",
  "extra_sample",
];

export function isScalingAction(action: ActionType): boolean {
  return (SCALING_ACTIONS as readonly string[]).includes(action);
}

export function isOutboundMessage(action: ActionType): boolean {
  return action === "followup_message" || action === "reachout_message";
}
