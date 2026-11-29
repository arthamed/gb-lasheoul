import { getHeader, setResponseStatus } from "h3";
import { authorize } from "../../../../src/guardrails/auth";
import { getRuntime } from "../../../../src/runtime";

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
  await runtime.state.resumeKalodata();
  return { paused: false };
});
