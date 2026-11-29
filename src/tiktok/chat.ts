import { createHmac } from "node:crypto";

export interface SellerChatClient {
  sendText(input: { creatorOpenId: string; text: string }): Promise<{ messageId: string }>;
}

export class SellerChatNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SellerChatNotConfiguredError";
  }
}

export function tiktokStringToSign(input: {
  secret: string;
  path: string;
  query: Record<string, string>;
  body: string;
}): string {
  const keys = Object.keys(input.query)
    .filter((key) => key !== "sign" && key !== "access_token")
    .sort();
  let signed = input.secret + input.path;
  for (const key of keys) signed += key + input.query[key];
  signed += input.body + input.secret;
  return signed;
}

export function signTikTok(input: {
  secret: string;
  path: string;
  query: Record<string, string>;
  body: string;
}): string {
  return createHmac("sha256", input.secret).update(tiktokStringToSign(input)).digest("hex");
}

const NOT_CONFIGURED =
  "TikTok Seller Center chat belum dikonfigurasi. Butuh app_key, app_secret, access_token, shop_cipher, " +
  "dan TikTok Open ID creator. Endpoint yang dipakai: " +
  "POST /affiliate_seller/202508/conversations lalu POST /affiliate_seller/202412/conversations/{id}/messages. " +
  "Mode stub tidak mengirim pesan dan tidak boleh ditandai terkirim.";

export function createSellerChat(options: {
  mode: "stub" | "live";
  appKey: string;
  appSecret: string;
  accessToken: string;
  shopCipher: string;
  apiBase: string;
  fetchImpl?: typeof fetch;
}): SellerChatClient {
  const ready =
    options.mode === "live" &&
    Boolean(options.appKey && options.appSecret && options.accessToken && options.shopCipher);
  if (!ready) {
    return {
      async sendText() {
        throw new SellerChatNotConfiguredError(NOT_CONFIGURED);
      },
    };
  }

  const request = async (path: string, body: unknown): Promise<Record<string, unknown>> => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const serialized = JSON.stringify(body);
    const query: Record<string, string> = {
      app_key: options.appKey,
      timestamp,
      shop_cipher: options.shopCipher,
    };
    query.sign = signTikTok({ secret: options.appSecret, path, query, body: serialized });
    const params = new URLSearchParams(query);
    const response = await (options.fetchImpl ?? fetch)(`${options.apiBase}${path}?${params.toString()}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tts-access-token": options.accessToken,
      },
      body: serialized,
      signal: AbortSignal.timeout(20_000),
    });
    const payload = (await response.json()) as { code?: number; message?: string; data?: Record<string, unknown> };
    if (!response.ok || payload.code !== 0) {
      throw new Error(`TikTok IM gagal: ${payload.message ?? response.status}`);
    }
    return payload.data ?? {};
  };

  return {
    async sendText({ creatorOpenId, text }) {
      const opened = await request("/affiliate_seller/202508/conversations", {
        creator_open_id: creatorOpenId,
        only_need_conversation_id: true,
      });
      const conversation = opened.conversation as { conversation_id?: string } | undefined;
      const conversationId =
        (typeof opened.conversation_id === "string" ? opened.conversation_id : undefined) ??
        conversation?.conversation_id;
      if (!conversationId) throw new Error("TikTok tidak mengembalikan conversation_id");
      const sent = await request(`/affiliate_seller/202412/conversations/${conversationId}/messages`, {
        msg_type: "TEXT",
        content: JSON.stringify({ content: text }),
      });
      const messageId = typeof sent.message_id === "string" ? sent.message_id : "";
      return { messageId };
    },
  };
}
