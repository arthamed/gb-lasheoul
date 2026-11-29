import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { catalogProblems, skuSeed } from "../src/catalog";
import { configFrom, loadDotEnv } from "../src/config";
import { createBaseApp, fetchTenantToken, LarkHttp } from "../src/lark/http";
import { BASE_NAME, BASE_TIME_ZONE, tables } from "../src/lark/schema";
import { setupLarkBase } from "../src/lark/setup";

loadDotEnv();

const dryRun = process.argv.includes("--dry-run");
const allowIncomplete = process.argv.includes("--allow-incomplete-catalog");

if (dryRun) {
  console.log(
    JSON.stringify(
      {
        base: BASE_NAME,
        timeZone: BASE_TIME_ZONE,
        tables: tables.map((table) => ({
          name: table.name,
          fields: table.fields.map((field) => field.field_name),
        })),
        catalogProblems: catalogProblems(skuSeed),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const config = configFrom(process.env);
if (!config.lark.appId || !config.lark.appSecret) {
  console.error("LARK_APP_ID dan LARK_APP_SECRET wajib diisi. Lihat docs/lark-setup.md.");
  process.exit(1);
}

const token = await fetchTenantToken({
  apiBase: config.lark.apiBase,
  appId: config.lark.appId,
  appSecret: config.lark.appSecret,
});

let appToken = config.lark.appToken;
if (!appToken) {
  appToken = await createBaseApp({
    apiBase: config.lark.apiBase,
    token,
    name: BASE_NAME,
    timeZone: BASE_TIME_ZONE,
  });
  console.log(`Base baru dibuat. Simpan app_token di ${config.larkIdsPath}.`);
}

const client = new LarkHttp({
  apiBase: config.lark.apiBase,
  appId: config.lark.appId,
  appSecret: config.lark.appSecret,
  appToken,
});

const report = await setupLarkBase({
  client,
  seeds: skuSeed,
  allowIncompleteCatalog: allowIncomplete,
  knownTableIds: config.lark.tables,
});

const saved = {
  appToken,
  tables: report.tableIds,
};
await mkdir(dirname(config.larkIdsPath), { recursive: true });
await writeFile(config.larkIdsPath, JSON.stringify(saved, null, 2));
console.log(JSON.stringify({ saved: config.larkIdsPath, ...report }, null, 2));
