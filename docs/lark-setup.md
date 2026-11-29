# Lark setup — OpenBot LASHEOUL

Tenant: **Lasheoul Official / CV Sinar Kreasi Digital** on Lark (larksuite.com), not Feishu China and not an existing ERP.

The server talks to Lark with a Custom App. Lark Base is the database. The four groups are the human control plane. Nothing in this repo can create the app or the groups for you; both are done in the Lark UI, then the ids go into `.env`.

## 1. Custom App

1. Open [Lark Developer Console](https://open.larksuite.com/app) while logged into the Lasheoul tenant.
2. Create a **Custom App**. Name it `OpenBot LASHEOUL`.
3. Add these permissions (scopes). Names in the console are the English labels; enable the one that matches:

   - View, comment, edit and manage Base (create the base, tables, fields, and records)
   - Send messages as the app (`im:message:send_as_bot`)
   - Read messages in group chats where the bot is mentioned, or receive all group messages the bot can see (`im:message.receive_v1`). Required for `/stop-agent`.
   - Obtain user ID is optional. The server keys roles off `open_id`.

4. Enable **Bot**.
5. Events and callbacks. Set the request URL to `https://<your-host>/api/lark/webhook` for both:
   - Event `im.message.receive_v1`
   - Card callback `card.action.trigger` (schema 2.0)
6. On **Encryption**, copy the **Verification Token** and set an **Encrypt Key**. Put both in `.env` as `LARK_VERIFICATION_TOKEN` and `LARK_ENCRYPT_KEY`. With an encrypt key set, the server rejects any callback whose `X-Lark-Signature` does not match. Leave the key empty only while debugging; production should set it.
7. Publish the app version in the tenant.

Credentials from **Credentials & Basic Info**:

- `LARK_APP_ID`
- `LARK_APP_SECRET`

## 2. Four groups

Create these groups in Lark and add the OpenBot bot to each one. Names can include the `#` or not; the server only needs the `chat_id` (`oc_...`).

| Env | Group | Who is in it |
| --- | --- | --- |
| `LARK_CHAT_OPS_AFFILIATE` | `#ops-affiliate` | Affiliate Specialist, Manager |
| `LARK_CHAT_OPS_PROCUREMENT` | `#ops-procurement-stok` | Procurement, Head Ops |
| `LARK_CHAT_OPS_AFTERSALES` | `#ops-aftersales` | CS / After-Sales, Warehouse |
| `LARK_CHAT_ALERT_RPA` | `#alert-rpa-system` | Owner, whoever fixes RPA |

This build posts approval cards to `#ops-affiliate` and RPA alerts to `#alert-rpa-system`. The other two ids are stored so later agents use the same app. Sample-stock warnings are printed on the affiliate card, not as a separate procurement post.

To read a `chat_id` after the bot is a member, call `GET https://open.larksuite.com/open-apis/im/v1/chats` with the tenant access token. Match the group name. Do not paste tokens into git.

## 3. Role map

`LARK_ROLE_MAP` is JSON from Lark `open_id` to a role. The approval webhook checks this server-side. A click from an unknown `open_id` does nothing.

```json
{
  "ou_owner_open_id": "owner",
  "ou_manager_open_id": "manager",
  "ou_specialist_open_id": "affiliate_specialist"
}
```

| Role | Can approve |
| --- | --- |
| `affiliate_specialist` | Sample send, follow-up chat |
| `manager`, `owner` | Those, plus special commission, reward/challenge, exclusive collab, extra samples |

`/stop-agent` is accepted from any mapped role. `/start-agent` and `/resume-rpa` need Manager or Owner. The HTTP routes `/api/guardrails/stop` and `/api/guardrails/start` use `OPENBOT_EXECUTE_TOKEN` instead of a Lark role; that token is the server-side kill switch.

## 4. Create the Base

```bash
cp .env.example .env
# fill LARK_APP_ID, LARK_APP_SECRET, tokens, role map, chat ids
npm install
npm run setup:lark -- --dry-run
npm run setup:lark
```

`--dry-run` prints the four tables and does not call Lark.

A real run creates Base **OpenBot LASHEOUL** (timezone `Asia/Jakarta`) if `LARK_BASE_APP_TOKEN` is empty, then creates any missing table or field. It writes `data/lark-base.json` (gitignored) with the app token and table ids. Run it again any time; existing tables, fields, and SKU codes are left in place.

The seed is the BigSeller inventory export for warehouse WH Lasheoul: `catalog/lasheoul-sku-bigseller.csv`, 37 SKUs. Hero is only `LSL-8` Doll Face and `LSL-5` Baby Doll. Every other row, including bundles and the two accessories, is Second. `Batas Stok 95` is set only on the heroes, at 95% of that export's available quantity (LSL-8 → 367, LSL-5 → 185). HPP is the weighted average cost. `Tipe` is `single`, `bundle`, or `accessory`. There is no bundle-to-component map; the stock warning reads the hero row itself. `--allow-incomplete-catalog` remains only for a broken file.

## 5. Cards

Approval cards use schema 2.0 and three buttons:

**Setuju & Eksekusi** · **Edit Draf** · **Tolak / Eskalasi**

Edit and Reject never send a TikTok message. Approve sends a follow-up only when the audit row exists, the role is allowed, the agent is not stopped, and the daily cap is not full.
