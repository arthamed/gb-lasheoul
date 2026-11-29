import { getRuntime } from "../../src/runtime";

export default defineEventHandler(async () => {
  const runtime = getRuntime();
  const state = await runtime.state.read();
  return {
    ok: true,
    service: "openbot-lasheoul",
    agent: "affiliate",
    stopped: state.stopped,
    stoppedAt: state.stoppedAt,
    paused: state.paused,
    scheduler: runtime.config.schedulerEnabled,
    connectors: {
      bigseller: runtime.config.bigseller.mode,
      kalodata: runtime.config.kalodata.mode,
      tiktokChat: runtime.config.tiktok.mode,
    },
  };
});
