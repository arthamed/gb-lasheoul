import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface PauseInfo {
  reason: string;
  detail: string;
  at: string;
}

export interface TokenUsage {
  day: string;
  used: number;
  halted: boolean;
}

export interface RuntimeState {
  stopped: boolean;
  stoppedAt: string | null;
  stoppedBy: string | null;
  paused: {
    kalodata?: PauseInfo;
    kaloboost?: PauseInfo;
  };
  tokens: TokenUsage;
}

export interface StateStore {
  read(): Promise<RuntimeState>;
  stop(by: string, at: Date): Promise<RuntimeState>;
  start(at: Date): Promise<RuntimeState>;
  pauseKalodata(info: PauseInfo): Promise<RuntimeState>;
  resumeKalodata(): Promise<RuntimeState>;
  pauseKaloboost(info: PauseInfo): Promise<RuntimeState>;
  resumeKaloboost(): Promise<RuntimeState>;
  resumeRpa(): Promise<RuntimeState>;
  addTokens(day: string, amount: number): Promise<RuntimeState>;
  markTokenHalt(day: string): Promise<RuntimeState>;
}

const EMPTY: RuntimeState = {
  stopped: false,
  stoppedAt: null,
  stoppedBy: null,
  paused: {},
  tokens: { day: "", used: 0, halted: false },
};

function tokensFrom(value: Partial<TokenUsage> | undefined, fallback: TokenUsage): TokenUsage {
  return {
    day: value?.day ?? fallback.day,
    used: value?.used ?? fallback.used,
    halted: value?.halted ?? fallback.halted,
  };
}

export function createFileState(path: string): StateStore {
  let chain: Promise<void> = Promise.resolve();

  async function load(): Promise<RuntimeState> {
    try {
      const raw = await readFile(path, "utf8");
      const parsed = JSON.parse(raw) as RuntimeState;
      return {
        stopped: Boolean(parsed.stopped),
        stoppedAt: parsed.stoppedAt ?? null,
        stoppedBy: parsed.stoppedBy ?? null,
        paused: parsed.paused ?? {},
        tokens: tokensFrom(parsed.tokens, EMPTY.tokens),
      };
    } catch {
      return { ...EMPTY, paused: {} };
    }
  }

  function update(mutator: (state: RuntimeState) => void): Promise<RuntimeState> {
    const run = chain.then(async () => {
      const state = await load();
      mutator(state);
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      await writeFile(tmp, JSON.stringify(state, null, 2));
      await rename(tmp, path);
      return state;
    });
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  return {
    read: load,
    stop(by, at) {
      return update((state) => {
        state.stopped = true;
        state.stoppedAt = at.toISOString();
        state.stoppedBy = by;
      });
    },
    start() {
      return update((state) => {
        state.stopped = false;
        state.stoppedAt = null;
        state.stoppedBy = null;
      });
    },
    pauseKalodata(info) {
      return update((state) => {
        state.paused.kalodata = info;
      });
    },
    resumeKalodata() {
      return update((state) => {
        delete state.paused.kalodata;
      });
    },
    pauseKaloboost(info) {
      return update((state) => {
        state.paused.kaloboost = info;
      });
    },
    resumeKaloboost() {
      return update((state) => {
        delete state.paused.kaloboost;
      });
    },
    resumeRpa() {
      return update((state) => {
        delete state.paused.kalodata;
        delete state.paused.kaloboost;
      });
    },
    addTokens(day, amount) {
      return update((state) => {
        if (state.tokens.day !== day) state.tokens = { day, used: 0, halted: false };
        state.tokens.used += amount;
      });
    },
    markTokenHalt(day) {
      return update((state) => {
        if (state.tokens.day !== day) state.tokens = { day, used: 0, halted: true };
        else state.tokens.halted = true;
      });
    },
  };
}

export function createMemoryState(initial?: Partial<RuntimeState>): StateStore {
  let state: RuntimeState = {
    ...EMPTY,
    ...initial,
    paused: { ...(initial?.paused ?? {}) },
    tokens: tokensFrom(initial?.tokens, EMPTY.tokens),
  };
  const snapshot = (): RuntimeState => structuredClone(state);
  return {
    async read() {
      return snapshot();
    },
    async stop(by, at) {
      state.stopped = true;
      state.stoppedAt = at.toISOString();
      state.stoppedBy = by;
      return snapshot();
    },
    async start() {
      state.stopped = false;
      state.stoppedAt = null;
      state.stoppedBy = null;
      return snapshot();
    },
    async pauseKalodata(info) {
      state.paused.kalodata = info;
      return snapshot();
    },
    async resumeKalodata() {
      delete state.paused.kalodata;
      return snapshot();
    },
    async pauseKaloboost(info) {
      state.paused.kaloboost = info;
      return snapshot();
    },
    async resumeKaloboost() {
      delete state.paused.kaloboost;
      return snapshot();
    },
    async resumeRpa() {
      delete state.paused.kalodata;
      delete state.paused.kaloboost;
      return snapshot();
    },
    async addTokens(day, amount) {
      if (state.tokens.day !== day) state.tokens = { day, used: 0, halted: false };
      state.tokens.used += amount;
      return snapshot();
    },
    async markTokenHalt(day) {
      if (state.tokens.day !== day) state.tokens = { day, used: 0, halted: true };
      else state.tokens.halted = true;
      return snapshot();
    },
  };
}
