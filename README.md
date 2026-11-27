# Malaky → Unify read-only APIs (Next.js App Router)

Designed from `appdb(20261127-112449).sql` (27 Nov 2026). These files are a drop-in starting implementation, **not a deployed service**.

## Prerequisites

- Existing Next.js **App Router** backend using `@/` alias to project root or adjust imports.
- `npm install @supabase/supabase-js` (and TypeScript types, if not already installed). The `server-only` marker is supported by Next.js.
- Supabase SQL Editor: run `sql/001_unify_readonly_endpoints.sql` on a staging DB first; production after verification.
- Vercel Project Settings → Environment Variables: set 4 values from `.env.example` for staging and production; redeploy.
- Generate separate API keys with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` (run twice). Never put them in `NEXT_PUBLIC_` or `EXPO_PUBLIC_` variables.
- Vercel / WAF: configure per-key rate limits, especially `customers`; consider IP allowlisting for Unify, access logs with no customer data, and key rotation. Customer search now has a Redis-backed fail-closed rate limit (30 requests per 60 seconds, 300 per hour, per partner credential).

## Routes

- `GET https://api.almalaky.co/api/v1/integrations/unify/catalog` — `x-api-key: <UNIFY_CATALOG_API_KEY>`
- `GET https://api.almalaky.co/api/v1/integrations/unify/customers?search=059&limit=20&offset=0` — `x-api-key: <UNIFY_CUSTOMERS_API_KEY>`

Both are read-only, JSON, non-cacheable. Customer search needs at least two characters. Only registered users; no bulk download. The keys must be given over a secure separate channel. Do not expose service role to Unify.

## Response semantics

Catalog includes **all** products, including disabled, to support Unify mapping reconciliation. `is_active` and `availability_status` describe whether they can be sold. Includes attached categories, options/values, and *effective* eligible addon sets/overrides from existing `get_product_addons(product_id)` database logic. Prices in ILS.

Customer membership uses `cashback_effective_launch_at(user_id)`, current `cashback_settings`, non-cancelled confirmed-and-later qualifying orders created on/after effective launch. `available_balance = max(balance - reserved - recovery_due, 0)` and `can_redeem` respects threshold and activation. Does not return transaction history, addresses or authentication identifiers beyond profile ID.

## Examples

```sh
curl -H "x-api-key: YOUR_CATALOG_KEY" https://api.almalaky.co/api/v1/integrations/unify/catalog
curl -H "x-api-key: YOUR_CUSTOMERS_KEY" 'https://api.almalaky.co/api/v1/integrations/unify/customers?search=059&limit=20'
```

## QA checklist before exposing to vendor

1. Test `401` without API key and with wrong key.
2. Match catalog product count, names, category links, option/value price modifiers and per-product addon overrides against customer app.
3. Test registered Silver, Gold, inactive-cashback account, pilot user, reserved balance, and recovery-due.
4. Test cancelled order and tier demotion.
5. Verify both routes return correct results after backend deploy; no changes to mobile app required.
6. Grant vendor only the **two generated keys**, not the Supabase `service_role` key.

## Caveat

These two APIs **do not implement order sending**, wallet redemption, or wallet mutation. Unify's receiving API / HMAC 1.1 integration is a separate later workstream. Need vendor agreement if they intend to *redeem* wallet in POS: merely viewing balance is not enough for safe redemption.

## Pre-deployment verification (integrated backend)

1. Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in `.env.local` (and in Vercel Production). Use the REST credentials of a dedicated Upstash Redis database. The customer endpoint returns `503` if rate-limit storage is unavailable; it never silently bypasses protection.
2. Set two **different** 32+ character `UNIFY_*_API_KEY` secrets and replace any previously exposed secrets. Keys should be shared only through a separate secure channel.
3. Run `npm ci`, then `npm run build`. Start the local server using `npm run dev`.
4. In another terminal, run `npm run test:unify`. This checks authorization `401`, crossed keys, catalog Arabic Unicode and response shape, customer response, and search validation. It prints **no customer data or secrets**.
5. Optional **only on local/staging**: `npm run test:unify -- --rate-limit` sends up to 35 additional customer requests and verifies `429`. This temporarily exhausts the credential's minute quota; do not run against production.
6. Check Vercel logs: no names, search strings, phone numbers, or secrets should be logged. Verify Redis rate counters are shared across Vercel instances.
7. Catalog currently has no per-request Redis quota. For further hardening, add Vercel WAF/API-level limits and optional trusted IP restrictions for catalog.

**About Arabic text:** JSON is UTF-8. Windows PowerShell 5.1 `Invoke-RestMethod` can render UTF-8 as broken symbols; the test decodes raw response as UTF-8 independently and checks Arabic characters. Postman and PowerShell 7 are better manual viewers.

**Important:** Changes have not been tested against your actual Supabase service or Vercel environment. No production resources are changed by this package.
