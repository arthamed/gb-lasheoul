import { cardCallbackResponse } from "./cards";
import { decryptLark, tokensMatch, verifyLarkSignature } from "./signature";
import { assertCanStart, assertCanStop, RoleDenied, type Role } from "./roles";
import { handleDecision, type ServiceDeps } from "../affiliate/service";
import type { AuditStore } from "../domain";
import { AGENT_NAME } from "../domain";
import type { StateStore } from "../state";
import type { CardDecision } from "./cards";

export interface CallbackDeps {
  verificationToken: string;
  encryptKey: string;
  now: () => Date;
  service: ServiceDeps;
  state: StateStore;
  audit: AuditStore;
  roleFor: (openId: string) => Role | null;
  reply: (chatId: string, text: string) => Promise<void>;
}

export async function handleLarkCallback(
  deps: CallbackDeps,
  rawBody: string,
  headers: { timestamp: string; nonce: string; signature: string },
): Promise<{ status: number; body: unknown }> {
  if (deps.encryptKey) {
    const ok = verifyLarkSignature({
      timestamp: headers.timestamp,
      nonce: headers.nonce,
      encryptKey: deps.encryptKey,
      rawBody,
      signature: headers.signature,
      now: deps.now(),
    });
    if (!ok) return { status: 401, body: { error: "tanda tangan Lark tidak valid" } };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { error: "body bukan JSON" } };
  }

  if (isEncrypted(parsed)) {
    if (!deps.encryptKey) return { status: 401, body: { error: "body terenkripsi tanpa LARK_ENCRYPT_KEY" } };
    try {
      parsed = JSON.parse(decryptLark(deps.encryptKey, parsed.encrypt));
    } catch {
      return { status: 400, body: { error: "gagal mendekripsi body Lark" } };
    }
  }

  const token = tokenOf(parsed);
  if (!tokensMatch(deps.verificationToken, token)) {
    return { status: 401, body: { error: "verification token tidak cocok" } };
  }

  if (isUrlVerification(parsed)) {
    return { status: 200, body: { challenge: parsed.challenge } };
  }

  const eventType = headerEventType(parsed);
  if (eventType === "card.action.trigger") {
    return handleCard(deps, parsed);
  }
  if (eventType === "im.message.receive_v1") {
    await handleCommand(deps, parsed);
    return { status: 200, body: {} };
  }

  return { status: 200, body: {} };
}

async function handleCard(deps: CallbackDeps, parsed: unknown): Promise<{ status: number; body: unknown }> {
  const action = actionValue(parsed);
  const openId = operatorOpenId(parsed);
  const eventId = headerEventId(parsed);
  if (!action || (action.decision !== "approve" && action.decision !== "edit" && action.decision !== "reject")) {
    return { status: 200, body: cardCallbackResponse({ toastType: "error", toast: "tombol tidak dikenali" }) };
  }
  if (!action.request_id) {
    return { status: 200, body: cardCallbackResponse({ toastType: "error", toast: "request_id kosong" }) };
  }
  const result = await handleDecision(deps.service, {
    requestId: action.request_id,
    decision: action.decision,
    openId,
    eventId,
  });
  return {
    status: 200,
    body: cardCallbackResponse({
      toastType: result.toastType,
      toast: result.toast,
      ...(result.card ? { card: result.card } : {}),
    }),
  };
}

async function handleCommand(deps: CallbackDeps, parsed: unknown): Promise<void> {
  const text = messageText(parsed);
  const command = commandFromText(text);
  if (!command) return;
  const openId = senderOpenId(parsed);
  const chatId = messageChatId(parsed);
  const now = deps.now();
  try {
    if (command === "/stop-agent") {
      assertCanStop(deps.roleFor(openId));
      await deps.state.stop(openId, now);
      await deps.audit.create({
        requestId: `guardrail-stop-${now.toISOString()}`,
        timestamp: now.toISOString(),
        agent: AGENT_NAME,
        actionText: "/stop-agent",
        actionType: "guardrail",
        status: "Dieksekusi",
        openId,
        pic: openId,
      });
      if (chatId) await deps.reply(chatId, "OpenBot affiliate berhenti. Aksi eksekusi ditolak sampai /start-agent.");
      return;
    }
    if (command === "/start-agent") {
      assertCanStart(deps.roleFor(openId));
      await deps.state.start(now);
      await deps.audit.create({
        requestId: `guardrail-start-${now.toISOString()}`,
        timestamp: now.toISOString(),
        agent: AGENT_NAME,
        actionText: "/start-agent",
        actionType: "guardrail",
        status: "Dieksekusi",
        openId,
        pic: openId,
      });
      if (chatId) await deps.reply(chatId, "OpenBot affiliate jalan lagi.");
      return;
    }
    assertCanStart(deps.roleFor(openId));
    await deps.state.resumeRpa();
    await deps.audit.create({
      requestId: `guardrail-resume-${now.toISOString()}`,
      timestamp: now.toISOString(),
      agent: AGENT_NAME,
      actionText: "/resume-rpa",
      actionType: "guardrail",
      status: "Dieksekusi",
      openId,
      pic: openId,
    });
    if (chatId) await deps.reply(chatId, "Jeda RPA Kalodata dan Kaloboost dilepas. Job berikutnya boleh jalan.");
  } catch (error) {
    if (error instanceof RoleDenied && chatId) {
      await deps.reply(chatId, error.message);
    }
  }
}

export function commandFromText(text: string): "/stop-agent" | "/start-agent" | "/resume-rpa" | null {
  const cleaned = text.replace(/<at[^>]*>.*?<\/at>/g, " ").replace(/@_user_\d+/g, " ").trim();
  const first = cleaned.split(/\s+/)[0];
  if (first === "/stop-agent" || first === "/start-agent" || first === "/resume-rpa") return first;
  return null;
}

function isEncrypted(value: unknown): value is { encrypt: string } {
  return Boolean(value && typeof value === "object" && "encrypt" in value && typeof value.encrypt === "string");
}

function isUrlVerification(value: unknown): value is { type: "url_verification"; challenge: string; token?: string } {
  return Boolean(
    value &&
      typeof value === "object" &&
      "type" in value &&
      value.type === "url_verification" &&
      "challenge" in value &&
      typeof value.challenge === "string",
  );
}

function tokenOf(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if ("token" in value && typeof value.token === "string") return value.token;
  if ("header" in value && value.header && typeof value.header === "object" && "token" in value.header) {
    const token = value.header.token;
    return typeof token === "string" ? token : undefined;
  }
  return undefined;
}

function headerEventType(value: unknown): string {
  if (!value || typeof value !== "object" || !("header" in value) || !value.header || typeof value.header !== "object") {
    return "";
  }
  const eventType = "event_type" in value.header ? value.header.event_type : "";
  return typeof eventType === "string" ? eventType : "";
}

function headerEventId(value: unknown): string {
  if (!value || typeof value !== "object" || !("header" in value) || !value.header || typeof value.header !== "object") {
    return "";
  }
  const eventId = "event_id" in value.header ? value.header.event_id : "";
  return typeof eventId === "string" ? eventId : "";
}

function actionValue(value: unknown): { decision?: CardDecision; request_id?: string; action_type?: string } | null {
  if (!value || typeof value !== "object" || !("event" in value) || !value.event || typeof value.event !== "object") {
    return null;
  }
  const event = value.event;
  if (!("action" in event) || !event.action || typeof event.action !== "object") return null;
  const raw = "value" in event.action ? event.action.value : null;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  return {
    decision: typeof record.decision === "string" ? (record.decision as CardDecision) : undefined,
    request_id: typeof record.request_id === "string" ? record.request_id : undefined,
    action_type: typeof record.action_type === "string" ? record.action_type : undefined,
  };
}

function operatorOpenId(value: unknown): string {
  const event = eventOf(value);
  if (!event || !("operator" in event) || !event.operator || typeof event.operator !== "object") return "";
  const openId = "open_id" in event.operator ? event.operator.open_id : "";
  return typeof openId === "string" ? openId : "";
}

function senderOpenId(value: unknown): string {
  const event = eventOf(value);
  if (!event || !("sender" in event) || !event.sender || typeof event.sender !== "object") return "";
  const sender = event.sender;
  if (!("sender_id" in sender) || !sender.sender_id || typeof sender.sender_id !== "object") return "";
  const openId = "open_id" in sender.sender_id ? sender.sender_id.open_id : "";
  return typeof openId === "string" ? openId : "";
}

function messageChatId(value: unknown): string {
  const message = messageOf(value);
  const chatId = message && "chat_id" in message ? message.chat_id : "";
  return typeof chatId === "string" ? chatId : "";
}

function messageText(value: unknown): string {
  const message = messageOf(value);
  if (!message || message.message_type !== "text" || typeof message.content !== "string") return "";
  try {
    const content = JSON.parse(message.content) as { text?: string };
    return content.text ?? "";
  } catch {
    return "";
  }
}

function eventOf(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || !("event" in value) || !value.event || typeof value.event !== "object") {
    return null;
  }
  return value.event as Record<string, unknown>;
}

function messageOf(value: unknown): { message_type?: string; content?: string; chat_id?: string } | null {
  const event = eventOf(value);
  if (!event || !("message" in event) || !event.message || typeof event.message !== "object") return null;
  return event.message as { message_type?: string; content?: string; chat_id?: string };
}
