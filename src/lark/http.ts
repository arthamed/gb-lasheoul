import type { FieldSpec } from "./schema";
import type { LarkBaseClient, LarkRecord } from "./base";

interface TokenCache {
  token: string;
  expiresAt: number;
}

export class LarkHttpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LarkHttpError";
  }
}

export class LarkHttp implements LarkBaseClient {
  private token: TokenCache | null = null;

  constructor(
    private readonly options: {
      apiBase: string;
      appId: string;
      appSecret: string;
      appToken: string;
      fetchImpl?: typeof fetch;
    },
  ) {}

  private async tenantToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.token;
    const response = await (this.options.fetchImpl ?? fetch)(`${this.options.apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app_id: this.options.appId, app_secret: this.options.appSecret }),
    });
    const body = (await response.json()) as { code?: number; msg?: string; tenant_access_token?: string; expire?: number };
    if (!response.ok || body.code !== 0 || !body.tenant_access_token) {
      throw new LarkHttpError(`tenant token gagal: ${body.msg ?? response.status}`);
    }
    this.token = {
      token: body.tenant_access_token,
      expiresAt: Date.now() + (body.expire ?? 7200) * 1000,
    };
    return body.tenant_access_token;
  }

  private async request<T>(method: string, path: string, payload?: unknown): Promise<T> {
    const token = await this.tenantToken();
    const response = await (this.options.fetchImpl ?? fetch)(`${this.options.apiBase}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json; charset=utf-8",
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await response.json()) as { code?: number; msg?: string; data?: T };
    if (!response.ok || body.code !== 0) {
      throw new LarkHttpError(`${method} ${path} gagal: ${body.msg ?? response.status}`);
    }
    return body.data as T;
  }

  private appPath(suffix: string): string {
    return `/open-apis/bitable/v1/apps/${this.options.appToken}${suffix}`;
  }

  async listTables() {
    const items: { id: string; name: string }[] = [];
    let pageToken = "";
    do {
      const query = pageToken ? `?page_size=100&page_token=${encodeURIComponent(pageToken)}` : "?page_size=100";
      const data = await this.request<{ items?: { table_id: string; name: string }[]; page_token?: string; has_more?: boolean }>(
        "GET",
        `${this.appPath("/tables")}${query}`,
      );
      for (const item of data.items ?? []) items.push({ id: item.table_id, name: item.name });
      pageToken = data.has_more ? data.page_token ?? "" : "";
    } while (pageToken);
    return items;
  }

  async createTable(name: string, fields: FieldSpec[]) {
    const data = await this.request<{ table_id: string }>("POST", this.appPath("/tables"), {
      table: { name, default_view_name: "Grid", fields },
    });
    return { id: data.table_id };
  }

  async listFields(tableId: string) {
    const items: { id: string; name: string }[] = [];
    let pageToken = "";
    do {
      const query = pageToken ? `?page_size=100&page_token=${encodeURIComponent(pageToken)}` : "?page_size=100";
      const data = await this.request<{ items?: { field_id: string; field_name: string }[]; page_token?: string; has_more?: boolean }>(
        "GET",
        `${this.appPath(`/tables/${tableId}/fields`)}${query}`,
      );
      for (const item of data.items ?? []) items.push({ id: item.field_id, name: item.field_name });
      pageToken = data.has_more ? data.page_token ?? "" : "";
    } while (pageToken);
    return items;
  }

  async createField(tableId: string, field: FieldSpec) {
    const data = await this.request<{ field?: { field_id: string } }>(
      "POST",
      this.appPath(`/tables/${tableId}/fields`),
      field,
    );
    return { id: data.field?.field_id ?? "" };
  }

  async listRecords(tableId: string) {
    const items: LarkRecord[] = [];
    let pageToken = "";
    do {
      const query = pageToken ? `?page_size=500&page_token=${encodeURIComponent(pageToken)}` : "?page_size=500";
      const data = await this.request<{
        items?: { record_id: string; fields: Record<string, unknown> }[];
        page_token?: string;
        has_more?: boolean;
      }>("GET", `${this.appPath(`/tables/${tableId}/records`)}${query}`);
      for (const item of data.items ?? []) items.push({ id: item.record_id, fields: item.fields ?? {} });
      pageToken = data.has_more ? data.page_token ?? "" : "";
    } while (pageToken);
    return items;
  }

  async createRecord(tableId: string, fields: Record<string, unknown>) {
    const data = await this.request<{ record?: { record_id: string } }>(
      "POST",
      this.appPath(`/tables/${tableId}/records`),
      { fields },
    );
    if (!data.record?.record_id) throw new LarkHttpError("create record tanpa record_id");
    return { id: data.record.record_id };
  }

  async updateRecord(tableId: string, recordId: string, fields: Record<string, unknown>) {
    await this.request("PUT", this.appPath(`/tables/${tableId}/records/${recordId}`), { fields });
  }
}

export async function createBaseApp(options: {
  apiBase: string;
  token: string;
  name: string;
  timeZone: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const response = await (options.fetchImpl ?? fetch)(`${options.apiBase}/open-apis/bitable/v1/apps`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${options.token}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({ name: options.name, time_zone: options.timeZone }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json()) as { code?: number; msg?: string; data?: { app?: { app_token?: string } } };
  const appToken = body.data?.app?.app_token;
  if (!response.ok || body.code !== 0 || !appToken) {
    throw new LarkHttpError(`buat Base gagal: ${body.msg ?? response.status}`);
  }
  return appToken;
}

export async function fetchTenantToken(options: {
  apiBase: string;
  appId: string;
  appSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const response = await (options.fetchImpl ?? fetch)(`${options.apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ app_id: options.appId, app_secret: options.appSecret }),
  });
  const body = (await response.json()) as { code?: number; msg?: string; tenant_access_token?: string };
  if (!response.ok || body.code !== 0 || !body.tenant_access_token) {
    throw new LarkHttpError(`tenant token gagal: ${body.msg ?? response.status}`);
  }
  return body.tenant_access_token;
}

export class LarkMessenger {
  private token: TokenCache | null = null;

  constructor(
    private readonly options: {
      apiBase: string;
      appId: string;
      appSecret: string;
      fetchImpl?: typeof fetch;
    },
  ) {}

  private async tenantToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.token;
    const response = await (this.options.fetchImpl ?? fetch)(
      `${this.options.apiBase}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ app_id: this.options.appId, app_secret: this.options.appSecret }),
      },
    );
    const body = (await response.json()) as { code?: number; msg?: string; tenant_access_token?: string; expire?: number };
    if (!response.ok || body.code !== 0 || !body.tenant_access_token) {
      throw new LarkHttpError(`tenant token gagal: ${body.msg ?? response.status}`);
    }
    this.token = { token: body.tenant_access_token, expiresAt: Date.now() + (body.expire ?? 7200) * 1000 };
    return body.tenant_access_token;
  }

  async send(chatId: string, msgType: "interactive" | "text", content: unknown): Promise<{ messageId: string }> {
    if (!chatId) throw new LarkHttpError("chat_id kosong");
    const token = await this.tenantToken();
    const response = await (this.options.fetchImpl ?? fetch)(
      `${this.options.apiBase}/open-apis/im/v1/messages?receive_id_type=chat_id`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({
          receive_id: chatId,
          msg_type: msgType,
          content: JSON.stringify(content),
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    const body = (await response.json()) as { code?: number; msg?: string; data?: { message_id?: string } };
    if (!response.ok || body.code !== 0) {
      throw new LarkHttpError(`kirim pesan gagal: ${body.msg ?? response.status}`);
    }
    return { messageId: body.data?.message_id ?? "" };
  }
}
