export type FieldType = 1 | 2 | 3 | 5;

export interface FieldSpec {
  field_name: string;
  type: FieldType;
  ui_type: "Text" | "Number" | "SingleSelect" | "DateTime";
  property?: Record<string, unknown>;
}

function text(name: string): FieldSpec {
  return { field_name: name, type: 1, ui_type: "Text" };
}

function number(name: string): FieldSpec {
  return { field_name: name, type: 2, ui_type: "Number", property: { formatter: "0.00" } };
}

function select(name: string, options: string[]): FieldSpec {
  return {
    field_name: name,
    type: 3,
    ui_type: "SingleSelect",
    property: { options: options.map((option) => ({ name: option })) },
  };
}

function date(name: string): FieldSpec {
  return {
    field_name: name,
    type: 5,
    ui_type: "DateTime",
    property: { date_formatter: "yyyy-MM-dd HH:mm", auto_fill: false },
  };
}

export interface TableSpec {
  key: "sku" | "affiliate" | "rating" | "audit";
  name: string;
  fields: FieldSpec[];
}

export const BASE_NAME = "OpenBot LASHEOUL";
export const BASE_TIME_ZONE = "Asia/Jakarta";

export const tables: TableSpec[] = [
  {
    key: "sku",
    name: "SKU_Master_&_Stok",
    fields: [
      text("SKU"),
      text("Nama Varian"),
      select("Level", ["Hero", "Second"]),
      select("Tipe", ["single", "bundle", "accessory"]),
      number("HPP"),
      number("Stok Ready"),
      number("DAS"),
      number("DAS 14"),
      number("DAS 30"),
      number("Lead Time Hari"),
      number("Batas Stok 95"),
      select("Status PO Aktif", ["Tidak Ada", "Diajukan", "Dikirim", "Sebagian Diterima", "Selesai"]),
      date("Terakhir Sinkron"),
      text("Catatan"),
    ],
  },
  {
    key: "affiliate",
    name: "Affiliate_&_Sample_Tracker",
    fields: [
      text("Nama Creator"),
      text("ID Platform"),
      text("TikTok Open ID"),
      text("Kontak"),
      select("Tier", ["Nano", "Micro", "Mid", "Macro", "KOL"]),
      select("Status Reachout", ["Prospek", "Belum", "Dikirim", "Dibalas", "Deal", "Ditolak", "Tidak Respon"]),
      select("Jenis Deal", ["Belum", "Live", "Content"]),
      text("SKU Sampel"),
      select("Status Approve", ["Belum", "Menunggu", "Disetujui", "Ditolak", "Revisi"]),
      text("Resi"),
      date("Tgl Terima"),
      date("Deadline Konten"),
      select("Status Video", ["Belum Tayang", "Tayang", "Dihapus", "Tidak Diketahui"]),
      text("Link Video"),
      number("Views"),
      number("GMV"),
      number("Biaya Sampel"),
      select("Treatment", ["Belum", "Monitor", "Stop", "Scale"]),
      number("Rasio GMV"),
      select("Follow-up H+3", ["Belum", "Menunggu Approve", "Terkirim", "Ditolak"]),
      select("Follow-up H+7", ["Belum", "Menunggu Approve", "Terkirim", "Ditolak"]),
      date("Terakhir Sinkron"),
    ],
  },
  {
    key: "rating",
    name: "Rating_&_AfterSales_Log",
    fields: [
      text("Order ID"),
      text("Toko"),
      text("SKU"),
      number("Bintang"),
      text("Isi Ulasan"),
      select("Klasifikasi", ["Belum", "Internal", "Customer"]),
      text("Draf Solusi"),
      select("Status Approve", ["Belum", "Menunggu", "Disetujui", "Ditolak", "Revisi"]),
      text("Status Follow-up"),
      text("Perubahan Rating"),
    ],
  },
  {
    key: "audit",
    name: "Agent_Audit_&_Approval_Log",
    fields: [
      date("Timestamp"),
      text("Nama Agent"),
      text("Aksi Diajukan"),
      select("Tipe Aksi", [
        "sample_send",
        "followup_message",
        "special_commission",
        "reward_challenge",
        "exclusive_collab",
        "extra_sample",
        "stop_creator",
        "reachout_message",
        "sync_job",
        "guardrail",
      ]),
      select("Status", ["Menunggu", "Revisi", "Tolak", "Dieksekusi", "Error"]),
      text("PIC"),
      text("Open ID"),
      text("Request ID"),
      text("Payload"),
      text("Log Error"),
      text("Hasil Eksekusi"),
      text("Event ID"),
    ],
  },
];

export const tableByKey = Object.fromEntries(tables.map((table) => [table.key, table])) as Record<
  TableSpec["key"],
  TableSpec
>;
