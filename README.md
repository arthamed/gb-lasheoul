# OpenBot LASHEOUL

Foundation for the Affiliate & KOL agent, including its wording loop. Lark Base is the database, Lark groups are the control plane, and every outbound creator message waits for an approval click. The model writes Indonesian sentences only. It does not choose ratios, dates, or Stop/Scale.

Tenant: Lasheoul Official / CV Sinar Kreasi Digital, on Lark (larksuite.com). This service does not call any existing ERP.

## What is running

- Schema-as-code and an idempotent setup script for the four Lark Base tables: `SKU_Master_&_Stok`, `Affiliate_&_Sample_Tracker`, `Rating_&_AfterSales_Log`, `Agent_Audit_&_Approval_Log`.
- BigSeller stock and daily average sales, behind a typed client. Stub until the private API PDF is confirmed.
- Kalodata creator video status, views, and GMV via Playwright. Login expiry, captcha, and a missing result table pause the job and alert `#alert-rpa-system`.
- Scheduler at 08:00 and 16:00 Asia/Jakarta: BigSeller sync, Kalodata sync, Kaloboost prospect import, then the affiliate agent.
- Tools: critical Hero SKUs, overdue creators, the Stop/Scale calculator, approval cards, and the signed Lark webhook.
- Affiliate agent loop. It classifies each creator in code (prospect, awaiting reply, Live/Content deal, sample shipped, sample received, H+3, H+7, posted, Stop, Monitor, Scale), asks the model for a reachout, follow-up, or one-line reason, and submits the action through the existing card. Monitor does not create a card.
- Kaloboost Creator Hunter. It imports eyelash/beauty candidates as `Prospek`, skips handles already in the tracker, and sends the approved reachout through Kaloboost rather than TikTok Seller Center chat. A dead login, captcha, or unknown page pauses the job and alerts `#alert-rpa-system`.
- Guardrails: `/stop-agent`, separate read and execute tokens, 5–8 tool calls per creator, a per-tool timeout, and a daily token budget that halts the agent and alerts `#alert-rpa-system`.

Stock & PO drafting and After-Sales replies are later stages. The rating table is created so the Base matches the blueprint. Nothing writes reviews yet.

## Stop / Scale

Computed in code, never by a model. After 14 Jakarta calendar days from `Tgl Terima`:

`ratio = creator GMV / sample cost`

- `< 1` Stop
- `> 3` Scale
- otherwise Monitor, including exactly 1 and exactly 3

Before day 14, or if the sample cost is missing, the result is `Belum`. Scaling actions execute only when the result is Scale and the click is from a Manager or Owner. A Hero SKU under its `Batas Stok 95` adds a stock warning on the sample card. It does not block the click.

The rules in Indonesian are in [docs/sop-affiliate.md](docs/sop-affiliate.md).

## Run locally

```bash
cp .env.example .env
npm install
npm test
npm run dev
```

`npm run dev` does not start the scheduler unless `OPENBOT_SCHEDULER=on`. Production (`NODE_ENV=production`) turns it on.

Health check: `GET /health` (no token).

| Call | Token | What it does |
| --- | --- | --- |
| `GET /api/tools/critical-skus` | read | Hero SKUs under `Batas Stok 95`, or with that cell empty |
| `GET /api/tools/overdue-creators` | read | No post at H+3 or H+7, plus the draft text |
| `POST /api/tools/stop-scale` | read | `{ gmv, sampleCost, sampleReceivedAt, asOf? }` |
| `POST /api/tools/propose` | execute | `{ actionType, creatorId, draft? }` sends a card, does not send TikTok |
| `POST /api/jobs/sync` | execute | `{ "jobs": ["bigseller", "kalodata", "kaloboost", "agent"] }`. `overdue` still runs the template-only chase. |
| `POST /api/lark/webhook` | Lark signature | Card clicks and `/stop-agent`, `/start-agent`, `/resume-rpa` |
| `POST /api/guardrails/stop` | execute | Same kill switch, without Lark |
| `POST /api/guardrails/start` | execute | Clears the kill switch |
| `POST /api/rpa/resume` | execute | Clears a Kalodata pause |

Send tokens as `Authorization: Bearer <token>`. The read token gets 403 on execute routes. Execute implies read.

Approval buttons on the card: **Setuju & Eksekusi**, **Edit Draf**, **Tolak / Eskalasi**. Edit and Reject never send a chat. Approve sends a TikTok follow-up only when an audit row exists for that card. There is no path that sends first and logs later.

## Lark

[docs/lark-setup.md](docs/lark-setup.md) is the click-path for the Custom App, the four groups, and the role map.

```bash
npm run setup:lark -- --dry-run
npm run setup:lark -- --allow-incomplete-catalog
```

The second command needs `LARK_APP_ID` and `LARK_APP_SECRET`. It creates the Base if `LARK_BASE_APP_TOKEN` is empty and writes `data/lark-base.json`. Running it again does not duplicate tables, fields, or SKU rows.

## Docker

```bash
cp .env.example .env
docker compose up --build
```

The image is Node 22 and Nitro. Chromium is installed for Kalodata. PostgreSQL and Redis are not used. Runtime flags (kill switch, RPA pause) and the Lark id file live in `./data`, which is mounted and gitignored.

Scheduler slots are 08:00 and 16:00 `Asia/Jakarta` (UTC+7, no daylight saving). A process that is down at the slot misses it. Catch up with `POST /api/jobs/sync`.

## Environment

Copy `.env.example`. Never commit `.env`, `data/lark-base.json`, or `data/kalodata-storage-state.json`.

| Variable | Purpose |
| --- | --- |
| `OPENBOT_READ_TOKEN`, `OPENBOT_EXECUTE_TOKEN` | Split read and execute. Both required before those routes answer. |
| `OPENBOT_SCHEDULER` | `on` / `off`. Default on only when `NODE_ENV=production`. |
| `AFFILIATE_DAILY_SEND_CAP` | Successful TikTok follow-ups per Jakarta day. Default 20. |
| `LARK_APP_ID`, `LARK_APP_SECRET` | Custom App on the Lasheoul tenant. |
| `LARK_VERIFICATION_TOKEN`, `LARK_ENCRYPT_KEY` | Callback auth. With an encrypt key set, a bad `X-Lark-Signature` is 401. |
| `LARK_BASE_APP_TOKEN`, `LARK_TABLE_*` | Filled by the setup script, or by `data/lark-base.json`. |
| `LARK_CHAT_*` | `oc_...` chat ids. Affiliate cards and RPA alerts need the first and the last. |
| `LARK_ROLE_MAP` | JSON `open_id` to `owner`, `manager`, or `affiliate_specialist`. |
| `BIGSELLER_MODE` | `stub` (default) or `live`. |
| `BIGSELLER_API_BASE_URL`, `BIGSELLER_APP_ID`, `BIGSELLER_APP_KEY`, `BIGSELLER_ACCESS_TOKEN` | From BigSeller after they approve API access. |
| `BIGSELLER_PATHS_CONFIRMED` | Must be `true` before any live HTTP call. The paths shipped here are placeholders. |
| `KALODATA_MODE` | `stub` or `live`. |
| `KALODATA_STORAGE_STATE` | Playwright storage state after a human login. Not committed. |
| `KALODATA_SEARCH_URL` | Page to open. `{id}` is replaced with `ID Platform`. The default URL is not a confirmed route. |
| `KALODATA_SELECTORS_JSON` | `{ "row", "gmv", "views", "link", "status" }`. Live mode pauses as a structure change until this is set from a real page. |
| `TIKTOK_CHAT_MODE` | `stub` or `live`. Stub throws. It does not mark a message sent. |
| `TIKTOK_APP_KEY`, `TIKTOK_APP_SECRET`, `TIKTOK_ACCESS_TOKEN`, `TIKTOK_SHOP_CIPHER` | TikTok Shop Affiliate Seller app. |
| `LLM_MODE`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Wording only. `stub` until a key is set. Live mode calls `{base}/chat/completions`. |
| `AGENT_DAILY_TOKEN_BUDGET` | Prompt + completion tokens per Jakarta day. Default 20000. Crossing it halts the agent and alerts `#alert-rpa-system`. |
| `AGENT_LOOP_CAP` | Tool calls per creator. Values outside 5–8 are clamped into that range. |
| `AGENT_TOOL_TIMEOUT_MS` | Per-tool timeout. Default 15000. |
| `KALOBOOST_MODE` | `stub` or `live`. Stub does not import creators and does not send. |
| `KALOBOOST_STORAGE_STATE` | Playwright session from `https://boost.kalowave.com`. Not the Kalodata cookie, and not committed. |
| `KALOBOOST_SEARCH_URL` | Default `https://boost.kalowave.com/`. Not a confirmed in-app route. |
| `KALOBOOST_SELECTORS_JSON` | At least `row` and `handle`. `messageInput` and `sendButton` are required before a live send, which still stays off until the click flow is confirmed. |
| `KALOBOOST_CATEGORY`, `KALOBOOST_FOLLOWERS_MIN`, `KALOBOOST_FOLLOWERS_MAX`, `KALOBOOST_GMV_MIN` | Filters applied in code. Category defaults to `Beauty`. |

## Tests

```bash
npm test
npm run typecheck
```

Covered: Stop/Scale boundaries, H+3 and H+7, Hero stock warning, role checks, read vs execute, approval gating, daily cap, kill switch, signature verification, idempotent Base setup, BigSeller "do not write zero on failure", Kalodata pause-and-alert-once, the TikTok sign string, creator classification, the model not choosing the verdict, the token budget halt, and the loop cap.

## What still needs real credentials

These are stubs on purpose. The typed interfaces are in the repo. Live mode does not invent a successful response.

1. **28 SKUs.** The blueprint names Doll Face, Baby Doll, Day Dream, Peachy, Butter Cup, and the eyelash curler. It does not list the other codes, HPP, or the 95% unit threshold. `src/catalog.ts` holds six `UNSET-*` placeholders. Doll Face and Baby Doll are Hero only as examples. Setup will not write them unless `--allow-incomplete-catalog` is passed. Replace the catalog, then run setup without that flag.
2. **BigSeller.** The public docs confirm the product exists and name `getInventoryListDetail`, `getOrderIds`, and `getOrderDetails`. They do not publish the base URL, the signing scheme, or the JSON body. The client refuses to call the network until `BIGSELLER_MODE=live` and `BIGSELLER_PATHS_CONFIRMED=true`. Header names in the live client are marked unverified. A failed or unparsed pull does not write stock or DAS as zero. DAS is `qty / 7`, `qty / 14`, and `qty / 30` from order lines, and only SKUs that appear in a successful sales payload are updated.
3. **Kalodata.** No public API. Live mode needs a logged-in storage state file and selectors copied from the current creator page. Until the selectors are set, the job pauses and posts to `#alert-rpa-system` instead of scraping. Login wall, captcha, and a missing result row do the same. `/resume-rpa` (Manager or Owner) or `POST /api/rpa/resume` clears the pause.
4. **TikTok Seller Center chat.** The documented calls are `POST /affiliate_seller/202508/conversations` and `POST /affiliate_seller/202412/conversations/{id}/messages` on `open-api.tiktokglobalshop.com`, signed with HMAC-SHA256. They need an Affiliate Seller app, `shop_cipher`, an access token, and each creator's `TikTok Open ID`. Without those, approve records an Error and sends nothing. Confirm the sign string against TikTok's sign debugger before the first live send. The daily cap still applies.
5. **Scaling side effects.** An approved Scale action writes `Treatment = Scale` and the ratio. It does not change TikTok commission, create a challenge, or book an exclusive collab. Those Seller Center APIs are not wired.
6. **Sample shipment.** Approve sets `Status Approve` to Disetujui. Resi and the physical send stay with the warehouse. There is no courier call.
7. **Public host.** Lark must reach `POST /api/lark/webhook` over HTTPS. The card callback has to answer within 3 seconds; keep this process near the tenant.
8. **LLM provider.** `LLM_API_KEY`, `LLM_BASE_URL`, and `LLM_MODEL` for an OpenAI-compatible chat API. Without them the loop uses a stub sentence and does not call the network. Set `AGENT_DAILY_TOKEN_BUDGET` before go-live. The few-shot lines in `src/affiliate/prompt.ts` are placeholders (Doll Face, Baby Doll, Day Dream, Peachy, Butter Cup) and should be replaced with real cases. If the audit table was created before `stop_creator` and `reachout_message` existed, add those options to Tipe Aksi. Add `Prospek` to Status Reachout if that field already exists. A fresh setup includes them.
9. **Kaloboost.** Same Kalodata account, separate session. Log in at `https://boost.kalowave.com` (the account is the Kalodata one; the cookie is on `kalowave.com`, so `KALODATA_STORAGE_STATE` does not work). The main account cannot be signed in twice, so don't run the Kalodata and Kaloboost browsers together on it. Reachout for prospects is sent by Kaloboost, not TikTok Seller Center chat, because the search returns a handle and the IM API needs a creator open id. Live search and send stay off until `KALOBOOST_SELECTORS_JSON` is copied from the current creator-search and message screens. The send click path throws instead of sending even after those selectors exist, until that flow is confirmed. Shop linking (Affiliate app auth for Indonesia) is done in the Kaloboost UI, not by this server. Reply polling is not confirmed against the live page, so it does not change statuses until it is.

## Layout

```
src/catalog.ts            placeholder SKUs and the 28-row gate
src/lark/                 schema, setup, cards, signature, Base client
src/affiliate/            classification, wording loop, Stop/Scale, approvals
src/llm/client.ts         OpenAI-compatible wording client, stub without a key
src/bigseller/            typed client and sync
src/kalodata/             page classifier and Playwright runner
src/kaloboost/            prospect import, dedupe, and reachout sender
src/tiktok/chat.ts        IM client, off until credentials exist
server/routes/            Nitro HTTP
scripts/setup-lark.ts     idempotent Base setup
docs/                     Lark console steps and the affiliate SOP
```
