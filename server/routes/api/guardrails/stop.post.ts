import { getHeader, setResponseStatus } from "h3";
import { AGENT_NAME } from "../../../../src/domain";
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
  const now = new Date();
  await runtime.state.stop("execute-token", now);
  if (runtime.larkConfigured) {
    await runtime.audit.create({
      requestId: `guardrail-stop-http-${now.toISOString()}`,
      timestamp: now.toISOString(),
      agent: AGENT_NAME,
      actionText: "/stop-agent via HTTP",
      actionType: "guardrail",
      status: "Dieksekusi",
      pic: "execute-token",
    });
  }
  return { stopped: true };
});
