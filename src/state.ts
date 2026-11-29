import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface PauseInfo {
  reason: string;
  detail: string;
  at: string;
}

export interface RuntimeState {
  stopped: boolean;
  stoppedAt: string | null;
  stoppedBy: string | null;
  paused: {
    kalodata?: PauseInfo;
  };
}

export interface StateStore {
  read(): Promise<RuntimeState>;
  stop(by: string, at: Date): Promise<RuntimeState>;
  start(at: Date): Promise<RuntimeState>;
  pauseKalodata(info: PauseInfo): Promise<RuntimeState>;
  resumeKalodata(): Promise<RuntimeState>;
}

const EMPTY: RuntimeState = {
  stopped: false,
  stoppedAt: null,
  stoppedBy: null,
  paused: {},
};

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
  };
}

export function createMemoryState(initial?: Partial<RuntimeState>): StateStore {
  let state: RuntimeState = {
    ...EMPTY,
    ...initial,
    paused: { ...(initial?.paused ?? {}) },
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
  };
}
