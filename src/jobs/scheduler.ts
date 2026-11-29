import { nextJakartaSlot } from "../time";
import { runJobs, type JobDeps } from "./run";

export function startScheduler(deps: JobDeps, log: (message: string) => void = console.error) {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const arm = () => {
    if (stopped) return;
    const wait = Math.max(1000, nextJakartaSlot(deps.now()).getTime() - deps.now().getTime());
    timer = setTimeout(() => {
      void runJobs(deps, ["bigseller", "kalodata", "kaloboost", "agent"])
        .catch((error: unknown) => {
          log(error instanceof Error ? error.message : "scheduler gagal");
        })
        .finally(arm);
    }, wait);
  };

  arm();
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
