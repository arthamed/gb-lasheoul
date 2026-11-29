import type { FieldSpec } from "./schema";

export interface LarkRecord {
  id: string;
  fields: Record<string, unknown>;
}

export interface LarkBaseClient {
  listTables(): Promise<{ id: string; name: string }[]>;
  createTable(name: string, fields: FieldSpec[]): Promise<{ id: string }>;
  listFields(tableId: string): Promise<{ id: string; name: string }[]>;
  createField(tableId: string, field: FieldSpec): Promise<{ id: string }>;
  listRecords(tableId: string): Promise<LarkRecord[]>;
  createRecord(tableId: string, fields: Record<string, unknown>): Promise<{ id: string }>;
  updateRecord(tableId: string, recordId: string, fields: Record<string, unknown>): Promise<void>;
}

export class MemoryBase implements LarkBaseClient {
  private seq = 1;
  private tables = new Map<string, { name: string; fields: { id: string; spec: FieldSpec }[]; records: LarkRecord[] }>();

  private next(prefix: string): string {
    this.seq += 1;
    return `${prefix}${this.seq}`;
  }

  async listTables() {
    return [...this.tables.entries()].map(([id, table]) => ({ id, name: table.name }));
  }

  async createTable(name: string, fields: FieldSpec[]) {
    const id = this.next("tbl");
    this.tables.set(id, {
      name,
      fields: fields.map((spec) => ({ id: this.next("fld"), spec })),
      records: [],
    });
    return { id };
  }

  private table(id: string) {
    const table = this.tables.get(id);
    if (!table) throw new Error(`table tidak ada: ${id}`);
    return table;
  }

  async listFields(tableId: string) {
    return this.table(tableId).fields.map((field) => ({ id: field.id, name: field.spec.field_name }));
  }

  async createField(tableId: string, field: FieldSpec) {
    const table = this.table(tableId);
    if (table.fields.some((item) => item.spec.field_name === field.field_name)) {
      throw new Error(`field sudah ada: ${field.field_name}`);
    }
    const id = this.next("fld");
    table.fields.push({ id, spec: field });
    return { id };
  }

  async listRecords(tableId: string) {
    return this.table(tableId).records.map((record) => ({ id: record.id, fields: { ...record.fields } }));
  }

  async createRecord(tableId: string, fields: Record<string, unknown>) {
    const id = this.next("rec");
    this.table(tableId).records.push({ id, fields: { ...fields } });
    return { id };
  }

  async updateRecord(tableId: string, recordId: string, fields: Record<string, unknown>) {
    const record = this.table(tableId).records.find((item) => item.id === recordId);
    if (!record) throw new Error(`record tidak ada: ${recordId}`);
    record.fields = { ...record.fields, ...fields };
  }
}
