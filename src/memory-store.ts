import type {
  AuditRow,
  AuditStore,
  CreatorRow,
  CreatorStore,
  NewAudit,
  ProspectInsert,
  SkuRow,
  SkuSeedWrite,
  SkuStore,
  SkuSyncPatch,
} from "./domain";
import { normalizeHandle } from "./kaloboost/filters";

function sku(partial: Partial<SkuRow> & Pick<SkuRow, "recordId" | "sku" | "namaVarian" | "level">): SkuRow {
  return {
    hpp: null,
    stokReady: null,
    das: null,
    das14: null,
    das30: null,
    leadTimeHari: 7,
    batasStok95: null,
    statusPo: "Tidak Ada",
    catatan: "",
    ...partial,
  };
}

export function createMemoryStores(input?: { skus?: SkuRow[]; creators?: CreatorRow[] }) {
  const skus = new Map<string, SkuRow>((input?.skus ?? []).map((row) => [row.recordId, { ...row }]));
  const creators = new Map<string, CreatorRow>((input?.creators ?? []).map((row) => [row.recordId, { ...row }]));
  const audits = new Map<string, AuditRow>();
  let seq = 1;
  const next = (prefix: string) => {
    seq += 1;
    return `${prefix}${seq}`;
  };

  const skuStore: SkuStore = {
    async list() {
      return [...skus.values()].map((row) => ({ ...row }));
    },
    async getBySku(code) {
      return [...skus.values()].find((row) => row.sku === code) ?? null;
    },
    async upsertSync(patch: SkuSyncPatch) {
      const existing = [...skus.values()].find((row) => row.sku === patch.sku);
      if (!existing) {
        const row = sku({
          recordId: next("sku"),
          sku: patch.sku,
          namaVarian: patch.sku,
          level: "Second",
          stokReady: patch.stokReady,
          das: patch.das ?? null,
          das14: patch.das14 ?? null,
          das30: patch.das30 ?? null,
          catatan: "Masuk otomatis dari BigSeller. Lengkapi level, HPP, dan Batas Stok 95.",
        });
        skus.set(row.recordId, row);
        return "created";
      }
      existing.stokReady = patch.stokReady;
      if (patch.das !== undefined) existing.das = patch.das;
      if (patch.das14 !== undefined) existing.das14 = patch.das14;
      if (patch.das30 !== undefined) existing.das30 = patch.das30;
      return "updated";
    },
    async seed(row: SkuSeedWrite) {
      if ([...skus.values()].some((item) => item.sku === row.sku)) return "skipped";
      const created = sku({
        recordId: next("sku"),
        sku: row.sku,
        namaVarian: row.namaVarian,
        level: row.level,
        hpp: row.hpp,
        batasStok95: row.batasStok95,
        leadTimeHari: row.leadTimeHari,
        catatan: row.catatan,
      });
      skus.set(created.recordId, created);
      return "created";
    },
  };

  const creatorStore: CreatorStore = {
    async list() {
      return [...creators.values()].map((row) => ({ ...row }));
    },
    async getById(id) {
      const row = creators.get(id);
      return row ? { ...row } : null;
    },
    async update(id, patch) {
      const row = creators.get(id);
      if (!row) throw new Error(`creator tidak ada: ${id}`);
      Object.assign(row, patch, { recordId: row.recordId });
    },
    async insertProspect(row: ProspectInsert) {
      const handle = normalizeHandle(row.platformId);
      if (!handle) return "duplicate";
      if ([...creators.values()].some((item) => normalizeHandle(item.platformId) === handle)) return "duplicate";
      const created = blankCreator({
        recordId: next("crea"),
        nama: row.nama || handle,
        platformId: handle,
        tier: row.tier,
        statusReachout: "Prospek",
        jenisDeal: "Belum",
        statusApprove: "Belum",
        gmv: row.gmv,
      });
      creators.set(created.recordId, created);
      return "created";
    },
    async applyReply(platformId, statusReachout) {
      const handle = normalizeHandle(platformId);
      let updated = false;
      for (const row of creators.values()) {
        if (normalizeHandle(row.platformId) !== handle) continue;
        row.statusReachout = statusReachout;
        updated = true;
      }
      return updated;
    },
    async applyKalodata(platformId, patch) {
      let count = 0;
      for (const row of creators.values()) {
        if (row.platformId !== platformId) continue;
        if (patch.statusVideo) row.statusVideo = patch.statusVideo;
        if (patch.linkVideo) row.linkVideo = patch.linkVideo;
        if (patch.views !== undefined) row.views = patch.views;
        if (patch.gmv !== undefined) row.gmv = patch.gmv;
        count += 1;
      }
      return count;
    },
  };

  const auditStore: AuditStore = {
    async create(entry: NewAudit) {
      const row: AuditRow = {
        recordId: next("aud"),
        requestId: entry.requestId,
        timestamp: entry.timestamp,
        agent: entry.agent,
        actionText: entry.actionText,
        actionType: entry.actionType,
        status: entry.status,
        pic: entry.pic ?? "",
        openId: entry.openId ?? "",
        payload: entry.payload ?? "",
        logError: entry.logError ?? "",
        result: entry.result ?? "",
        eventId: entry.eventId ?? "",
      };
      audits.set(row.requestId, row);
      return { ...row };
    },
    async update(requestId, patch) {
      const row = audits.get(requestId);
      if (!row) throw new Error(`audit tidak ada: ${requestId}`);
      Object.assign(row, patch, { requestId: row.requestId, recordId: row.recordId });
      return { ...row };
    },
    async getByRequestId(requestId) {
      const row = audits.get(requestId);
      return row ? { ...row } : null;
    },
    async list() {
      return [...audits.values()].map((row) => ({ ...row }));
    },
  };

  return { skus: skuStore, creators: creatorStore, audit: auditStore };
}

export function blankCreator(partial: Partial<CreatorRow> & Pick<CreatorRow, "recordId" | "nama">): CreatorRow {
  return {
    platformId: "",
    tiktokOpenId: "",
    kontak: "",
    tier: "Micro",
    statusReachout: "Deal",
    jenisDeal: "Content",
    skuSampel: "",
    statusApprove: "Belum",
    resi: "",
    tglTerima: null,
    deadlineKonten: null,
    statusVideo: "Belum Tayang",
    linkVideo: "",
    views: null,
    gmv: null,
    biayaSampel: null,
    treatment: "Belum",
    rasio: null,
    followupH3: "Belum",
    followupH7: "Belum",
    ...partial,
  };
}
