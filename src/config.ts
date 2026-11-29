import { existsSync, readFileSync } from "node:fs";
import type { Role } from "./lark/roles";

export interface AppConfig {
  schedulerEnabled: boolean;
  readToken: string;
  executeToken: string;
  dailySendCap: number;
  runtimeStatePath: string;
  larkIdsPath: string;
  lark: {
    appId: string;
    appSecret: string;
    verificationToken: string;
    encryptKey: string;
    apiBase: string;
    appToken: string;
    tables: {
      sku: string;
      affiliate: string;
      rating: string;
      audit: string;
    };
    chats: {
      affiliate: string;
      procurement: string;
      aftersales: string;
      alert: string;
    };
    roles: Record<string, Role>;
  };
  bigseller: {
    mode: "stub" | "live";
    baseUrl: string;
    appId: string;
    appKey: string;
    accessToken: string;
    pathsConfirmed: boolean;
    paths: {
      inventory: string;
      orderIds: string;
      orderDetails: string;
    };
  };
  kalodata: {
    mode: "stub" | "live";
    storageStatePath: string;
    searchUrl: string;
    selectors: KalodataSelectors | null;
  };
  tiktok: {
    mode: "stub" | "live";
    appKey: string;
    appSecret: string;
    accessToken: string;
    shopCipher: string;
    apiBase: string;
  };
  llm: {
    mode: "stub" | "live";
    baseUrl: string;
    apiKey: string;
    model: string;
    dailyTokenBudget: number;
    loopCap: number;
    toolTimeoutMs: number;
  };
  kaloboost: {
    mode: "stub" | "live";
    storageStatePath: string;
    searchUrl: string;
    selectors: KaloboostSelectors | null;
    filters: {
      category: string;
      followersMin: number | null;
      followersMax: number | null;
      gmvMin: number | null;
    };
  };
}

export interface KalodataSelectors {
  row: string;
  gmv: string;
  views: string;
  link: string;
  status: string;
}

export interface KaloboostSelectors {
  row: string;
  handle: string;
  name?: string;
  followers?: string;
  gmv?: string;
  category?: string;
  reply?: string;
  messageInput?: string;
  sendButton?: string;
}

export function loadDotEnv(file = ".env"): void {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return value === "1" || value === "true" || value === "on" || value === "yes";
}

function mode(value: string | undefined): "stub" | "live" {
  return value === "live" ? "live" : "stub";
}

/** The affiliate loop cap stays inside 5–8. Values outside that range are pulled in. */
export function optionalNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function kaloboostSelectors(raw: string | undefined): AppConfig["kaloboost"]["selectors"] {
  if (!raw) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  if (typeof row.row !== "string" || typeof row.handle !== "string") return null;
  const text = (key: string) => (typeof row[key] === "string" ? row[key] : undefined);
  return {
    row: row.row,
    handle: row.handle,
    ...(text("name") ? { name: text("name") } : {}),
    ...(text("followers") ? { followers: text("followers") } : {}),
    ...(text("gmv") ? { gmv: text("gmv") } : {}),
    ...(text("category") ? { category: text("category") } : {}),
    ...(text("reply") ? { reply: text("reply") } : {}),
    ...(text("messageInput") ? { messageInput: text("messageInput") } : {}),
    ...(text("sendButton") ? { sendButton: text("sendButton") } : {}),
  };
}

export function clampLoopCap(value: string | undefined): number {
  const parsed = Number(value ?? "6");
  if (!Number.isFinite(parsed)) return 6;
  return Math.min(8, Math.max(5, Math.round(parsed)));
}

export function configFrom(env: NodeJS.ProcessEnv): AppConfig {
  let roles: Record<string, Role> = {};
  if (env.LARK_ROLE_MAP) {
    const parsed: unknown = JSON.parse(env.LARK_ROLE_MAP);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [openId, role] of Object.entries(parsed)) {
        if (role === "owner" || role === "manager" || role === "affiliate_specialist") {
          roles[openId] = role;
        }
      }
    }
  }

  let selectors: KalodataSelectors | null = null;
  if (env.KALODATA_SELECTORS_JSON) {
    const parsed: unknown = JSON.parse(env.KALODATA_SELECTORS_JSON);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const row = parsed as Record<string, unknown>;
      if (
        typeof row.row === "string" &&
        typeof row.gmv === "string" &&
        typeof row.views === "string" &&
        typeof row.link === "string" &&
        typeof row.status === "string"
      ) {
        selectors = {
          row: row.row,
          gmv: row.gmv,
          views: row.views,
          link: row.link,
          status: row.status,
        };
      }
    }
  }

  const production = env.NODE_ENV === "production";
  return {
    schedulerEnabled: flag(env.OPENBOT_SCHEDULER, production),
    readToken: env.OPENBOT_READ_TOKEN ?? "",
    executeToken: env.OPENBOT_EXECUTE_TOKEN ?? "",
    dailySendCap: Number(env.AFFILIATE_DAILY_SEND_CAP ?? "20"),
    runtimeStatePath: env.RUNTIME_STATE_PATH ?? "./data/runtime-state.json",
    larkIdsPath: env.LARK_IDS_PATH ?? "./data/lark-base.json",
    lark: {
      appId: env.LARK_APP_ID ?? "",
      appSecret: env.LARK_APP_SECRET ?? "",
      verificationToken: env.LARK_VERIFICATION_TOKEN ?? "",
      encryptKey: env.LARK_ENCRYPT_KEY ?? "",
      apiBase: (env.LARK_API_BASE ?? "https://open.larksuite.com").replace(/\/$/, ""),
      appToken: env.LARK_BASE_APP_TOKEN ?? "",
      tables: {
        sku: env.LARK_TABLE_SKU ?? "",
        affiliate: env.LARK_TABLE_AFFILIATE ?? "",
        rating: env.LARK_TABLE_RATING ?? "",
        audit: env.LARK_TABLE_AUDIT ?? "",
      },
      chats: {
        affiliate: env.LARK_CHAT_OPS_AFFILIATE ?? "",
        procurement: env.LARK_CHAT_OPS_PROCUREMENT ?? "",
        aftersales: env.LARK_CHAT_OPS_AFTERSALES ?? "",
        alert: env.LARK_CHAT_ALERT_RPA ?? "",
      },
      roles,
    },
    bigseller: {
      mode: mode(env.BIGSELLER_MODE),
      baseUrl: (env.BIGSELLER_API_BASE_URL ?? "").replace(/\/$/, ""),
      appId: env.BIGSELLER_APP_ID ?? "",
      appKey: env.BIGSELLER_APP_KEY ?? "",
      accessToken: env.BIGSELLER_ACCESS_TOKEN ?? "",
      pathsConfirmed: flag(env.BIGSELLER_PATHS_CONFIRMED, false),
      paths: {
        inventory: env.BIGSELLER_PATH_INVENTORY ?? "/inventory/getInventoryListDetail",
        orderIds: env.BIGSELLER_PATH_ORDER_IDS ?? "/order/getOrderIds",
        orderDetails: env.BIGSELLER_PATH_ORDER_DETAILS ?? "/order/getOrderDetails",
      },
    },
    kalodata: {
      mode: mode(env.KALODATA_MODE),
      storageStatePath: env.KALODATA_STORAGE_STATE ?? "./data/kalodata-storage-state.json",
      searchUrl: env.KALODATA_SEARCH_URL ?? "https://www.kalodata.com/",
      selectors,
    },
    tiktok: {
      mode: mode(env.TIKTOK_CHAT_MODE),
      appKey: env.TIKTOK_APP_KEY ?? "",
      appSecret: env.TIKTOK_APP_SECRET ?? "",
      accessToken: env.TIKTOK_ACCESS_TOKEN ?? "",
      shopCipher: env.TIKTOK_SHOP_CIPHER ?? "",
      apiBase: (env.TIKTOK_API_BASE ?? "https://open-api.tiktokglobalshop.com").replace(/\/$/, ""),
    },
    llm: {
      mode: mode(env.LLM_MODE),
      baseUrl: (env.LLM_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, ""),
      apiKey: env.LLM_API_KEY ?? "",
      model: env.LLM_MODEL ?? "",
      dailyTokenBudget: Number(env.AGENT_DAILY_TOKEN_BUDGET ?? "20000"),
      loopCap: clampLoopCap(env.AGENT_LOOP_CAP),
      toolTimeoutMs: Math.max(1000, Number(env.AGENT_TOOL_TIMEOUT_MS ?? "15000") || 15000),
    },
    kaloboost: {
      mode: mode(env.KALOBOOST_MODE),
      storageStatePath: env.KALOBOOST_STORAGE_STATE ?? "./data/kaloboost-storage-state.json",
      searchUrl: env.KALOBOOST_SEARCH_URL ?? "https://boost.kalowave.com/",
      selectors: kaloboostSelectors(env.KALOBOOST_SELECTORS_JSON),
      filters: {
        category: env.KALOBOOST_CATEGORY ?? "Beauty",
        followersMin: optionalNumber(env.KALOBOOST_FOLLOWERS_MIN),
        followersMax: optionalNumber(env.KALOBOOST_FOLLOWERS_MAX),
        gmvMin: optionalNumber(env.KALOBOOST_GMV_MIN),
      },
    },
  };
}
