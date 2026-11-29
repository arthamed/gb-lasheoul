import type { AuditStore, CreatorStore, NewAudit, ProspectInsert, SkuStore, SkuSyncPatch } from "../domain";
import { normalizeHandle } from "../kaloboost/filters";
import type { LarkBaseClient } from "./base";
import { omitEmpty, readIso, readNumber, readText } from "./values";

export interface LarkTableIds {
  sku: string;
  affiliate: string;
  rating: string;
  audit: string;
}

function level(value: string): "Hero" | "Second" {
  return value === "Hero" ? "Hero" : "Second";
}

export function createLarkStores(client: LarkBaseClient, tables: LarkTableIds) {
  const skus: SkuStore = {
    async list() {
      const records = await client.listRecords(tables.sku);
      return records.map((record) => ({
        recordId: record.id,
        sku: readText(record.fields.SKU),
        namaVarian: readText(record.fields["Nama Varian"]),
        level: level(readText(record.fields.Level)),
        hpp: readNumber(record.fields.HPP),
        stokReady: readNumber(record.fields["Stok Ready"]),
        das: readNumber(record.fields.DAS),
        das14: readNumber(record.fields["DAS 14"]),
        das30: readNumber(record.fields["DAS 30"]),
        leadTimeHari: readNumber(record.fields["Lead Time Hari"]) ?? 7,
        batasStok95: readNumber(record.fields["Batas Stok 95"]),
        statusPo: readText(record.fields["Status PO Aktif"]) || null,
        catatan: readText(record.fields.Catatan),
      }));
    },
    async getBySku(code) {
      const rows = await this.list();
      return rows.find((row) => row.sku === code) ?? null;
    },
    async upsertSync(patch: SkuSyncPatch) {
      const records = await client.listRecords(tables.sku);
      const existing = records.find((record) => readText(record.fields.SKU) === patch.sku);
      const fields: Record<string, unknown> = {
        "Stok Ready": patch.stokReady,
        "Terakhir Sinkron": patch.syncedAt.getTime(),
      };
      if (patch.das !== undefined) fields.DAS = patch.das;
      if (patch.das14 !== undefined) fields["DAS 14"] = patch.das14;
      if (patch.das30 !== undefined) fields["DAS 30"] = patch.das30;
      if (!existing) {
        await client.createRecord(tables.sku, {
          ...fields,
          SKU: patch.sku,
          "Nama Varian": patch.sku,
          Level: "Second",
          "Lead Time Hari": 7,
          "Status PO Aktif": "Tidak Ada",
          Catatan: "Masuk otomatis dari BigSeller. Lengkapi level, HPP, dan Batas Stok 95.",
        });
        return "created";
      }
      await client.updateRecord(tables.sku, existing.id, fields);
      return "updated";
    },
    async seed(row) {
      const records = await client.listRecords(tables.sku);
      if (records.some((record) => readText(record.fields.SKU) === row.sku)) return "skipped";
      await client.createRecord(
        tables.sku,
        omitEmpty({
          SKU: row.sku,
          "Nama Varian": row.namaVarian,
          Level: row.level,
          HPP: row.hpp,
          "Batas Stok 95": row.batasStok95,
          "Lead Time Hari": row.leadTimeHari,
          Catatan: row.catatan,
          "Status PO Aktif": "Tidak Ada",
        }),
      );
      return "created";
    },
  };

  const creators: CreatorStore = {
    async list() {
      const records = await client.listRecords(tables.affiliate);
      return records.map((record) => ({
        recordId: record.id,
        nama: readText(record.fields["Nama Creator"]),
        platformId: readText(record.fields["ID Platform"]),
        tiktokOpenId: readText(record.fields["TikTok Open ID"]),
        kontak: readText(record.fields.Kontak),
        tier: readText(record.fields.Tier),
        statusReachout: readText(record.fields["Status Reachout"]),
        jenisDeal: readText(record.fields["Jenis Deal"]),
        skuSampel: readText(record.fields["SKU Sampel"]),
        statusApprove: readText(record.fields["Status Approve"]),
        resi: readText(record.fields.Resi),
        tglTerima: readIso(record.fields["Tgl Terima"]),
        deadlineKonten: readIso(record.fields["Deadline Konten"]),
        statusVideo: readText(record.fields["Status Video"]) || "Belum Tayang",
        linkVideo: readText(record.fields["Link Video"]),
        views: readNumber(record.fields.Views),
        gmv: readNumber(record.fields.GMV),
        biayaSampel: readNumber(record.fields["Biaya Sampel"]),
        treatment: readText(record.fields.Treatment) || "Belum",
        rasio: readNumber(record.fields["Rasio GMV"]),
        followupH3: readText(record.fields["Follow-up H+3"]) || "Belum",
        followupH7: readText(record.fields["Follow-up H+7"]) || "Belum",
      }));
    },
    async getById(id) {
      const rows = await this.list();
      return rows.find((row) => row.recordId === id) ?? null;
    },
    async update(id, patch) {
      const fields: Record<string, unknown> = {};
      if (patch.statusApprove !== undefined) fields["Status Approve"] = patch.statusApprove;
      if (patch.statusVideo !== undefined) fields["Status Video"] = patch.statusVideo;
      if (patch.linkVideo !== undefined) fields["Link Video"] = patch.linkVideo;
      if (patch.views !== undefined && patch.views !== null) fields.Views = patch.views;
      if (patch.gmv !== undefined && patch.gmv !== null) fields.GMV = patch.gmv;
      if (patch.treatment !== undefined) fields.Treatment = patch.treatment;
      if (patch.rasio !== undefined && patch.rasio !== null) fields["Rasio GMV"] = patch.rasio;
      if (patch.followupH3 !== undefined) fields["Follow-up H+3"] = patch.followupH3;
      if (patch.followupH7 !== undefined) fields["Follow-up H+7"] = patch.followupH7;
      if (patch.statusReachout !== undefined) fields["Status Reachout"] = patch.statusReachout;
      await client.updateRecord(tables.affiliate, id, fields);
    },
    async insertProspect(row: ProspectInsert) {
      const handle = normalizeHandle(row.platformId);
      if (!handle) return "duplicate";
      const records = await client.listRecords(tables.affiliate);
      if (records.some((record) => normalizeHandle(readText(record.fields["ID Platform"])) === handle)) return "duplicate";
      const fields: Record<string, unknown> = {
        "Nama Creator": row.nama || handle,
        "ID Platform": handle,
        Tier: row.tier,
        "Status Reachout": "Prospek",
        "Jenis Deal": "Belum",
        "Status Approve": "Belum",
        "Status Video": "Belum Tayang",
        Treatment: "Belum",
        "Follow-up H+3": "Belum",
        "Follow-up H+7": "Belum",
        "Terakhir Sinkron": Date.now(),
      };
      if (row.gmv != null) fields.GMV = row.gmv;
      await client.createRecord(tables.affiliate, fields);
      return "created";
    },
    async applyReply(platformId, statusReachout) {
      const handle = normalizeHandle(platformId);
      const records = await client.listRecords(tables.affiliate);
      let updated = false;
      for (const record of records) {
        if (normalizeHandle(readText(record.fields["ID Platform"])) !== handle) continue;
        await client.updateRecord(tables.affiliate, record.id, { "Status Reachout": statusReachout });
        updated = true;
      }
      return updated;
    },
    async applyKalodata(platformId, patch) {
      const records = await client.listRecords(tables.affiliate);
      let count = 0;
      for (const record of records) {
        if (readText(record.fields["ID Platform"]) !== platformId) continue;
        const fields: Record<string, unknown> = { "Terakhir Sinkron": patch.syncedAt.getTime() };
        if (patch.statusVideo) fields["Status Video"] = patch.statusVideo;
        if (patch.linkVideo) fields["Link Video"] = patch.linkVideo;
        if (patch.views !== undefined) fields.Views = patch.views;
        if (patch.gmv !== undefined) fields.GMV = patch.gmv;
        await client.updateRecord(tables.affiliate, record.id, fields);
        count += 1;
      }
      return count;
    },
  };

  const audit: AuditStore = {
    async create(entry: NewAudit) {
      const fields = {
        Timestamp: Date.parse(entry.timestamp),
        "Nama Agent": entry.agent,
        "Aksi Diajukan": entry.actionText,
        "Tipe Aksi": entry.actionType,
        Status: entry.status,
        PIC: entry.pic ?? "",
        "Open ID": entry.openId ?? "",
        "Request ID": entry.requestId,
        Payload: entry.payload ?? "",
        "Log Error": entry.logError ?? "",
        "Hasil Eksekusi": entry.result ?? "",
        "Event ID": entry.eventId ?? "",
      };
      const created = await client.createRecord(tables.audit, fields);
      return {
        recordId: created.id,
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
    },
    async update(requestId, patch) {
      const records = await client.listRecords(tables.audit);
      const existing = records.find((record) => readText(record.fields["Request ID"]) === requestId);
      if (!existing) throw new Error(`audit tidak ada: ${requestId}`);
      const fields: Record<string, unknown> = {};
      if (patch.status) fields.Status = patch.status;
      if (patch.timestamp) fields.Timestamp = Date.parse(patch.timestamp);
      if (patch.pic !== undefined) fields.PIC = patch.pic;
      if (patch.openId !== undefined) fields["Open ID"] = patch.openId;
      if (patch.logError !== undefined) fields["Log Error"] = patch.logError;
      if (patch.result !== undefined) fields["Hasil Eksekusi"] = patch.result;
      if (patch.eventId !== undefined) fields["Event ID"] = patch.eventId;
      if (patch.payload !== undefined) fields.Payload = patch.payload;
      await client.updateRecord(tables.audit, existing.id, fields);
      const row = await this.getByRequestId(requestId);
      if (!row) throw new Error(`audit tidak ada: ${requestId}`);
      return row;
    },
    async getByRequestId(requestId) {
      const rows = await this.list();
      return rows.find((row) => row.requestId === requestId) ?? null;
    },
    async list() {
      const records = await client.listRecords(tables.audit);
      return records.map((record) => ({
        recordId: record.id,
        requestId: readText(record.fields["Request ID"]),
        timestamp: readIso(record.fields.Timestamp) ?? new Date(0).toISOString(),
        agent: readText(record.fields["Nama Agent"]),
        actionText: readText(record.fields["Aksi Diajukan"]),
        actionType: readText(record.fields["Tipe Aksi"]) as NewAudit["actionType"],
        status: readText(record.fields.Status) as NewAudit["status"],
        pic: readText(record.fields.PIC),
        openId: readText(record.fields["Open ID"]),
        payload: readText(record.fields.Payload),
        logError: readText(record.fields["Log Error"]),
        result: readText(record.fields["Hasil Eksekusi"]),
        eventId: readText(record.fields["Event ID"]),
      }));
    },
  };

  return { skus, creators, audit };
}
