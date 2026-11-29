import { existsSync, readFileSync } from "node:fs";
import { configFrom, loadDotEnv, type AppConfig } from "./config";
import { createFileState, type StateStore } from "./state";
import { createBigSellerClient, type BigSellerClient } from "./bigseller/client";
import { createKalodataClient, type KalodataClient } from "./kalodata/client";
import { createSellerChat, type SellerChatClient } from "./tiktok/chat";
import { LarkHttp, LarkMessenger } from "./lark/http";
import { createLarkStores } from "./lark/store";
import { roleFor, type Role } from "./lark/roles";
import type { AuditStore, CreatorStore, SkuStore } from "./domain";
import type { ServiceDeps } from "./affiliate/service";
import { runAffiliateAgent } from "./affiliate/agent";
import { createLlmClient } from "./llm/client";
import { createKaloboostClient } from "./kaloboost/client";
import type { JobDeps } from "./jobs/run";
import type { CallbackDeps } from "./lark/callback";

export interface Runtime {
  config: AppConfig;
  state: StateStore;
  skus: SkuStore;
  creators: CreatorStore;
  audit: AuditStore;
  bigseller: BigSellerClient;
  kalodata: KalodataClient;
  chat: SellerChatClient;
  jobs: JobDeps;
  service: ServiceDeps;
  callback: CallbackDeps;
  larkConfigured: boolean;
}

let singleton: Runtime | undefined;

export function getRuntime(): Runtime {
  if (!singleton) {
    loadDotEnv();
    singleton = buildRuntime(configFrom(process.env));
  }
  return singleton;
}

export function buildRuntime(config: AppConfig, state?: StateStore): Runtime {
  const ids = readTableIds(config);
  const larkConfigured = Boolean(config.lark.appId && config.lark.appSecret && config.lark.appToken && ids.sku);
  const fileState = state ?? createFileState(config.runtimeStatePath);
  const base = new LarkHttp({
    apiBase: config.lark.apiBase,
    appId: config.lark.appId,
    appSecret: config.lark.appSecret,
    appToken: config.lark.appToken || "missing",
  });
  const stores = createLarkStores(base, {
    sku: ids.sku || "missing-sku",
    affiliate: ids.affiliate || "missing-affiliate",
    rating: ids.rating || "missing-rating",
    audit: ids.audit || "missing-audit",
  });
  const messenger = new LarkMessenger({
    apiBase: config.lark.apiBase,
    appId: config.lark.appId,
    appSecret: config.lark.appSecret,
  });
  const roles = (openId: string): Role | null => roleFor(openId, config.lark.roles);
  const inFlight = new Set<string>();
  const chat = createSellerChat(config.tiktok);
  const bigseller = createBigSellerClient(config.bigseller);
  const kalodata = createKalodataClient(config.kalodata);

  const service: ServiceDeps = {
    skus: stores.skus,
    creators: stores.creators,
    audit: stores.audit,
    state: fileState,
    chat,
    affiliateChatConfigured: Boolean(config.lark.chats.affiliate),
    sendCard: async (card) => messenger.send(config.lark.chats.affiliate, "interactive", card),
    now: () => new Date(),
    dailySendCap: config.dailySendCap,
    roleFor: roles,
    inFlight,
  };

  const alert = {
    send: async (text: string) => {
      if (!config.lark.chats.alert) {
        console.error(text);
        return;
      }
      await messenger.send(config.lark.chats.alert, "text", { text });
    },
  };
  const llm = createLlmClient(config.llm);
  const kaloboost = createKaloboostClient(config.kaloboost);
  service.outreach = kaloboost;
  const jobs: JobDeps = {
    skus: stores.skus,
    creators: stores.creators,
    audit: stores.audit,
    state: fileState,
    bigseller,
    kalodata,
    kaloboost,
    kaloboostFilters: config.kaloboost.filters,
    alert,
    service,
    now: () => new Date(),
    runAgent: () =>
      runAffiliateAgent({
        service,
        audit: stores.audit,
        state: fileState,
        llm,
        alert,
        now: () => new Date(),
        loopCap: config.llm.loopCap,
        toolTimeoutMs: config.llm.toolTimeoutMs,
        dailyTokenBudget: config.llm.dailyTokenBudget,
        dailySendCap: config.dailySendCap,
      }),
  };

  const callback: CallbackDeps = {
    verificationToken: config.lark.verificationToken,
    encryptKey: config.lark.encryptKey,
    now: () => new Date(),
    service,
    state: fileState,
    audit: stores.audit,
    roleFor: roles,
    reply: async (chatId, text) => {
      await messenger.send(chatId, "text", { text });
    },
  };

  return {
    config,
    state: fileState,
    skus: stores.skus,
    creators: stores.creators,
    audit: stores.audit,
    bigseller,
    kalodata,
    chat,
    jobs,
    service,
    callback,
    larkConfigured,
  };
}

function readTableIds(config: AppConfig): AppConfig["lark"]["tables"] {
  const fromEnv = config.lark.tables;
  if (fromEnv.sku && fromEnv.affiliate && fromEnv.audit) return fromEnv;
  if (!existsSync(config.larkIdsPath)) return fromEnv;
  try {
    const parsed = JSON.parse(readFileSync(config.larkIdsPath, "utf8")) as {
      appToken?: string;
      tables?: Partial<AppConfig["lark"]["tables"]>;
    };
    if (parsed.appToken && !config.lark.appToken) config.lark.appToken = parsed.appToken;
    return {
      sku: fromEnv.sku || parsed.tables?.sku || "",
      affiliate: fromEnv.affiliate || parsed.tables?.affiliate || "",
      rating: fromEnv.rating || parsed.tables?.rating || "",
      audit: fromEnv.audit || parsed.tables?.audit || "",
    };
  } catch {
    return fromEnv;
  }
}
