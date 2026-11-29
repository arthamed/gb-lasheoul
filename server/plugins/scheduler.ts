import { startScheduler } from "../../src/jobs/scheduler";
import { getRuntime } from "../../src/runtime";

export default defineNitroPlugin((nitroApp) => {
  const runtime = getRuntime();
  if (!runtime.config.schedulerEnabled) return;
  const handle = startScheduler(runtime.jobs);
  nitroApp.hooks.hook("close", () => {
    handle.stop();
  });
});
