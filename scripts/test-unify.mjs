#!/usr/bin/env node
// Run while `npm run dev` or `npm run start` is running locally.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

if (existsSync('.env.local') && typeof process.loadEnvFile === 'function') process.loadEnvFile('.env.local');
const base = (process.env.UNIFY_TEST_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const catalogKey = process.env.UNIFY_CATALOG_API_KEY;
const customerKey = process.env.UNIFY_CUSTOMERS_API_KEY;
if (!catalogKey || !customerKey || catalogKey === customerKey) {
  console.error('FAIL: configure two distinct UNIFY_CATALOG_API_KEY and UNIFY_CUSTOMERS_API_KEY in .env.local');
  process.exit(1);
}
const catalog = `${base}/api/v1/integrations/unify/catalog`;
const customers = `${base}/api/v1/integrations/unify/customers?search=059&limit=2`;

async function request(url, key) {
  const res = await fetch(url, { headers: key ? {'x-api-key': key} : {}, cache: 'no-store' });
  const raw = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type'), data: JSON.parse(raw.toString('utf8')) };
}
const checks = [
  ['catalog without key => 401', () => request(catalog), v => assert.equal(v.status, 401)],
  ['customers without key => 401', () => request(customers), v => assert.equal(v.status, 401)],
  ['catalog wrong key => 401', () => request(catalog, 'invalid-key'), v => assert.equal(v.status, 401)],
  ['customers wrong key => 401', () => request(customers, 'invalid-key'), v => assert.equal(v.status, 401)],
  ['customers key cannot read catalog => 401', () => request(catalog, customerKey), v => assert.equal(v.status, 401)],
  ['catalog key cannot read customers => 401', () => request(customers, catalogKey), v => assert.equal(v.status, 401)],
  ['valid catalog JSON and UTF-8 Arabic', () => request(catalog, catalogKey), v => {
    assert.equal(v.status, 200); assert.match(v.type || '', /application\/json/i);
    assert.equal(v.data.ok, true); assert.ok(Array.isArray(v.data.products));
    assert.ok(v.data.products.length > 0);
    assert.ok(v.data.products.some(p => /[\u0600-\u06FF]/.test(p.name)), 'No readable Arabic name found');
    assert.ok(!v.data.products.some(p => /Ø.|Ù./.test(p.name)), 'Possible mojibake in catalog names');
    assert.ok(v.data.products.some(p => Array.isArray(p.options)));
  }],
  ['valid customers JSON', () => request(customers, customerKey), v => {
    assert.equal(v.status, 200); assert.equal(v.data.ok, true);
    assert.ok(Array.isArray(v.data.customers));
    for (const c of v.data.customers) {
      assert.ok(['silver','gold'].includes(c.membership.tier));
      assert.ok(Number.isFinite(Number(c.wallet.available_balance)));
      if (c.full_name) assert.ok(!/[ØÙ][\u0080-\u00FF]/.test(c.full_name), 'Possible mojibake in customer name');
    }
  }],
  ['reject short search => 400', () => request(customers.replace('search=059','search=0'), customerKey), v => assert.equal(v.status,400)],
];
let failures = 0;
for (const [name, call, check] of checks) {
  try { const result = await call(); check(result); console.log('PASS', name); }
  catch (e) { failures++; console.error('FAIL', name, '-', e.message); }
}
if (process.argv.includes('--rate-limit')) {
  try {
    let limited = false;
    for (let i=0; i<35; i++) {
      const res = await request(customers, customerKey);
      if (res.status === 429) { limited = true; break; }
      assert.equal(res.status, 200);
    }
    assert.equal(limited, true, 'Expected 429 after customer request quota');
    console.log('PASS customers 429 rate limit');
  } catch(e) { failures++; console.error('FAIL customers 429 rate limit -', e.message); }
}
if (failures) { console.error(`${failures} test(s) failed`); process.exitCode = 1; }
else console.log('All selected checks passed. No customer data or API keys printed.');
