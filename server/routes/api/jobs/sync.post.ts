import { getHeader, readBody, setResponseStatus } from "h3";
import { authorize } from "../../../../src/guardrails/auth";
import { runJobs } from "../../../../src/jobs/run";
import { getRuntime } from "../../../../src/runtime";

const known = ["bigseller", "kalodata", "kaloboost", "overdue", "agent"] as const;

export default defineEventHandler(async (event) => {
  const runtime = getRuntime();
  const auth = authorize(getHeader(event, "authorization"), "execute", {
    read: runtime.config.readToken,
    execute: runtime.config.executeToken,
  });
  if (!auth.ok) {
    setResponseStatus(event, auth.status);
    return { error: auth.error };
  }
  const body = (await readBody(event).catch(() => ({}))) as { jobs?: string[] } | null;
  const requested = body?.jobs?.length ? body.jobs : [...known];
  const jobs = requested.filter((job): job is (typeof known)[number] => (known as readonly string[]).includes(job));
  if (jobs.length === 0) {
    setResponseStatus(event, 400);
    return { error: "jobs harus bigseller, kalodata, kaloboost, overdue, dan/atau agent" };
  }
  try {
    return await runJobs(runtime.jobs, jobs);
  } catch (error) {
    setResponseStatus(event, 500);
    return { error: error instanceof Error ? error.message : "job gagal" };
  }
});
