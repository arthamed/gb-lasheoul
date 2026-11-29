import { getHeader, readBody, setResponseStatus } from "h3";
import { evaluateStopScale } from "../../../../src/affiliate/rules";
import { authorize } from "../../../../src/guardrails/auth";
import { getRuntime } from "../../../../src/runtime";

export default defineEventHandler(async (event) => {
  const runtime = getRuntime();
  const auth = authorize(getHeader(event, "authorization"), "read", {
    read: runtime.config.readToken,
    execute: runtime.config.executeToken,
  });
  if (!auth.ok) {
    setResponseStatus(event, auth.status);
    return { error: auth.error };
  }
  const body = (await readBody(event)) as {
    gmv?: number;
    sampleCost?: number;
    sampleReceivedAt?: string;
    asOf?: string;
  };
  if (typeof body?.gmv !== "number" || typeof body.sampleCost !== "number" || !body.sampleReceivedAt) {
    setResponseStatus(event, 400);
    return { error: "butuh gmv, sampleCost, dan sampleReceivedAt" };
  }
  const received = new Date(body.sampleReceivedAt);
  const asOf = body.asOf ? new Date(body.asOf) : new Date();
  if (Number.isNaN(received.getTime()) || Number.isNaN(asOf.getTime())) {
    setResponseStatus(event, 400);
    return { error: "tanggal tidak valid" };
  }
  return evaluateStopScale({ gmv: body.gmv, sampleCost: body.sampleCost, sampleReceivedAt: received, asOf });
});
