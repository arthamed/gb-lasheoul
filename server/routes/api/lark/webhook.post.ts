import { getHeader, readRawBody, setResponseStatus } from "h3";
import { handleLarkCallback } from "../../../../src/lark/callback";
import { getRuntime } from "../../../../src/runtime";

export default defineEventHandler(async (event) => {
  const raw = (await readRawBody(event, "utf8")) ?? "";
  const runtime = getRuntime();
  const result = await handleLarkCallback(runtime.callback, raw, {
    timestamp: getHeader(event, "x-lark-request-timestamp") ?? "",
    nonce: getHeader(event, "x-lark-request-nonce") ?? "",
    signature: getHeader(event, "x-lark-signature") ?? "",
  });
  setResponseStatus(event, result.status);
  return result.body;
});
