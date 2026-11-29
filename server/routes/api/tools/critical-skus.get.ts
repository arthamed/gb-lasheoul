import { getHeader, setResponseStatus } from "h3";
import { criticalSkus } from "../../../../src/affiliate/rules";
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
  if (!runtime.larkConfigured) {
    setResponseStatus(event, 503);
    return { error: "Lark Base belum dikonfigurasi. Jalankan npm run setup:lark." };
  }
  const rows = criticalSkus(await runtime.skus.list());
  return { count: rows.length, rows };
});
