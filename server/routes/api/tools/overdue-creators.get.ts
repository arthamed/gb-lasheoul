import { getHeader, setResponseStatus } from "h3";
import { overdueCreators } from "../../../../src/affiliate/rules";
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
  const rows = overdueCreators(await runtime.creators.list(), new Date()).map((item) => ({
    creatorId: item.creator.recordId,
    nama: item.creator.nama,
    sku: item.creator.skuSampel,
    slot: item.slot,
    draft: item.draft,
  }));
  return { count: rows.length, rows };
});
