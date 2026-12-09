import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { parseVatId, isReverseChargeEligible, validateVatWithVies, clearViesCache } from '../src/vies.js';
import {
  initDatabase,
  createTursoAdapter,
  getOrCreateShop,
  updateShopSettings,
  canPerformCheck,
  recordVatCheck,
  exportVatChecksCsv,
  FREE_MONTHLY_LIMIT,
} from '../src/db.js';
import { verifyOAuthHmac, verifyAppProxySignature, verifyWebhookHmac } from '../src/shopify.js';
import { createAppServer } from '../src/server.js';

test('parseVatId validates and normalizes EU VAT numbers including GR -> EL', () => {
  const de = parseVatId(' de 123-456.789 ');
  assert.equal(de.ok, true);
  assert.equal(de.countryCode, 'DE');
  assert.equal(de.normalized, 'DE123456789');

  const gr = parseVatId('GR123456789');
  assert.equal(gr.ok, true);
  assert.equal(gr.countryCode, 'EL');
  assert.equal(gr.normalized, 'EL123456789');

  const nl = parseVatId('NL123456789B01');
  assert.equal(nl.ok, true);

  const bad = parseVatId('DE12345');
  assert.equal(bad.ok, false);

  const nonEu = parseVatId('US123456789');
  assert.equal(nonEu.ok, false);
});

test('isReverseChargeEligible distinguishes domestic vs cross-border EU B2B', () => {
  assert.equal(isReverseChargeEligible('NL', 'DE', true), true);
  assert.equal(isReverseChargeEligible('DE', 'DE', true), false);
  assert.equal(isReverseChargeEligible('NL', 'DE', false), false);
});

test('validateVatWithVies works in mock mode for valid cross-border, domestic, and invalid', async () => {
  const crossBorder = await validateVatWithVies('ATU12345678', { storeCountry: 'DE', mode: 'mock' });
  assert.equal(crossBorder.valid, true);
  assert.equal(crossBorder.reverseChargeEligible, true);
  assert.ok(crossBorder.consultationNumber.startsWith('WAPI-MOCK-AT-'));

  const domestic = await validateVatWithVies('DE123456789', { storeCountry: 'DE', mode: 'mock' });
  assert.equal(domestic.valid, true);
  assert.equal(domestic.reverseChargeEligible, false);

  const invalid = await validateVatWithVies('DE123456000', { storeCountry: 'DE', mode: 'mock' });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.reverseChargeEligible, false);
});

test('SQLite enforces Free plan monthly limit, Pro unlimited, and safe CSV export', async () => {
  const db = await initDatabase(':memory:');
  const shop = 'test-shop.myshopify.com';
  await getOrCreateShop(db, shop);

  for (let i = 0; i < FREE_MONTHLY_LIMIT; i++) {
    assert.equal((await canPerformCheck(db, shop)).allowed, true);
    await recordVatCheck(db, shop, {
      vatId: `NL12345678${i}B01`,
      countryCode: 'NL',
      valid: true,
      reverseChargeEligible: true,
      companyName: i === 0 ? '=CMD|calc' : 'Acme BV',
      consultationNumber: `WAPI-${i}`,
      source: 'vies_mock',
    });
  }

  assert.equal((await canPerformCheck(db, shop)).allowed, false);

  // Upgrade to Pro unlocks unlimited checks
  await updateShopSettings(db, shop, { plan: 'pro' });
  assert.equal((await canPerformCheck(db, shop)).allowed, true);

  const csv = await exportVatChecksCsv(db, shop);
  assert.ok(csv.includes('VIES Consultation Number'));
  assert.ok(csv.includes("'=CMD|calc")); // Formula injection neutralized
  db.close();
});

test('Turso Hrana v2 HTTP adapter encodes params and decodes rows', async () => {
  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody = null;

  const adapter = createTursoAdapter({
    url: 'libsql://vatguard-demo.turso.io',
    authToken: 'tok_secret_123',
    fetchImpl: async (url, opts) => {
      capturedUrl = url;
      capturedAuth = opts.headers.Authorization;
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        async json() {
          return {
            results: [
              {
                type: 'ok',
                response: {
                  result: {
                    cols: [{ name: 'shop' }, { name: 'token_expires_at' }],
                    rows: [[{ type: 'text', value: 'demo.myshopify.com' }, { type: 'integer', value: '1796841072' }]],
                    affected_row_count: 1,
                    last_insert_rowid: '7',
                  },
                },
              },
            ],
          };
        },
      };
    },
  });

  const row = await adapter.get('SELECT shop, token_expires_at FROM shops WHERE shop = ?', ['demo.myshopify.com']);
  assert.equal(capturedUrl, 'https://vatguard-demo.turso.io/v2/pipeline');
  assert.equal(capturedAuth, 'Bearer tok_secret_123');
  assert.deepEqual(capturedBody.requests[0].stmt.args, [{ type: 'text', value: 'demo.myshopify.com' }]);
  assert.equal(row.shop, 'demo.myshopify.com');
  assert.equal(row.token_expires_at, 1796841072);
});

test('Shopify OAuth, App Proxy, and Webhook HMAC verification', () => {
  const secret = 'shpss_test_secret_123';

  // OAuth HMAC
  const oauthParams = new URLSearchParams({
    code: 'abc123',
    shop: 'demo.myshopify.com',
    timestamp: '1700000000',
  });
  const oauthMsg = 'code=abc123&shop=demo.myshopify.com&timestamp=1700000000';
  oauthParams.set('hmac', crypto.createHmac('sha256', secret).update(oauthMsg).digest('hex'));
  assert.equal(verifyOAuthHmac(oauthParams, secret), true);
  oauthParams.set('hmac', '0'.repeat(64));
  assert.equal(verifyOAuthHmac(oauthParams, secret), false);

  // App Proxy signature
  const proxyParams = new URLSearchParams({
    shop: 'demo.myshopify.com',
    timestamp: '1700000000',
  });
  const proxyMsg = 'shop=demo.myshopify.comtimestamp=1700000000';
  proxyParams.set('signature', crypto.createHmac('sha256', secret).update(proxyMsg).digest('hex'));
  assert.equal(verifyAppProxySignature(proxyParams, secret), true);

  // Webhook HMAC
  const rawBody = Buffer.from(JSON.stringify({ shop_domain: 'demo.myshopify.com' }), 'utf8');
  const webhookHmac = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  assert.equal(verifyWebhookHmac(rawBody, webhookHmac, secret), true);
  assert.equal(verifyWebhookHmac(rawBody, 'invalid_hmac', secret), false);
});

test('End-to-end HTTP server: dashboard, validate, CSV export, and GDPR shop/redact', async () => {
  const secret = 'shpss_e2e_secret';
  const { server, db } = await createAppServer({
    dbPath: ':memory:',
    viesMode: 'mock',
    apiKey: 'test_api_key',
    apiSecret: secret,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Health
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    // Dashboard & Privacy Policy HTML
    const dashRes = await fetch(`${base}/?shop=berlin-shop.myshopify.com`);
    assert.equal(dashRes.status, 200);
    const dashHtml = await dashRes.text();
    assert.ok(dashHtml.includes('VatGuard'));

    const privRes = await fetch(`${base}/privacy`);
    assert.equal(privRes.status, 200);

    // Validate cross-border EU VAT ID
    const valRes = await fetch(`${base}/api/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop: 'berlin-shop.myshopify.com', vatId: 'NL123456789B01' }),
    });
    assert.equal(valRes.status, 200);
    const valData = await valRes.json();
    assert.equal(valData.valid, true);
    assert.equal(valData.reverseChargeEligible, true);

    // CSV Export contains the check
    const csvRes = await fetch(`${base}/api/checks.csv?shop=berlin-shop.myshopify.com`);
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('NL123456789B01'));

    // Official Reverse Charge PDF certificate & printable HTML invoice
    assert.ok(valData.checkId > 0);
    const pdfRes = await fetch(`${base}/api/checks/${valData.checkId}/certificate.pdf?shop=berlin-shop.myshopify.com`);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfText = Buffer.from(await pdfRes.arrayBuffer()).toString('utf8');
    assert.ok(pdfText.startsWith('%PDF-1.4'));
    assert.ok(pdfText.includes('NL123456789B01'));
    assert.ok(pdfText.includes('Reverse Charge'));

    const invRes = await fetch(`${base}/api/checks/${valData.checkId}/invoice?shop=berlin-shop.myshopify.com`);
    assert.equal(invRes.status, 200);
    const invHtml = await invRes.text();
    assert.ok(invHtml.includes('NL123456789B01'));
    assert.ok(invHtml.includes('Reverse Charge'));

    // GDPR shop/redact deletes all shop records
    const payload = Buffer.from(JSON.stringify({ shop_domain: 'berlin-shop.myshopify.com' }), 'utf8');
    const hmac = crypto.createHmac('sha256', secret).update(payload).digest('base64');
    const gdprRes = await fetch(`${base}/webhooks/gdpr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Topic': 'shop/redact',
        'X-Shopify-Hmac-Sha256': hmac,
      },
      body: payload,
    });
    assert.equal(gdprRes.status, 200);

    const afterChecks = await fetch(`${base}/api/checks?shop=berlin-shop.myshopify.com`).then((r) => r.json());
    assert.equal(afterChecks.checks.length, 0);

    // CSP header is set for valid shop domain
    assert.ok(
      (dashRes.headers.get('content-security-policy') || '').includes(
        'frame-ancestors https://berlin-shop.myshopify.com https://admin.shopify.com;'
      )
    );

    // Auto-OAuth redirect when Shopify launches `/` with valid HMAC and no access_token
    const oauthShop = 'new-merchant.myshopify.com';
    const ts = '1735000000';
    const oauthMsg = `shop=${oauthShop}&timestamp=${ts}`;
    const oauthHmac = crypto.createHmac('sha256', secret).update(oauthMsg).digest('hex');
    const oauthRes = await fetch(`${base}/?${oauthMsg}&hmac=${oauthHmac}`, { redirect: 'manual' });
    assert.equal(oauthRes.status, 302);
    assert.equal(oauthRes.headers.get('location'), `/auth?shop=${encodeURIComponent(oauthShop)}`);

    // app/uninstalled webhook clears access_token and resets plan to free
    await updateShopSettings(db, 'berlin-shop.myshopify.com', { access_token: 'shpat_test', plan: 'pro' });
    const uninstPayload = Buffer.from(JSON.stringify({ myshopify_domain: 'berlin-shop.myshopify.com' }), 'utf8');
    const uninstHmac = crypto.createHmac('sha256', secret).update(uninstPayload).digest('base64');
    const uninstRes = await fetch(`${base}/webhooks/app-uninstalled`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Topic': 'app/uninstalled',
        'X-Shopify-Hmac-Sha256': uninstHmac,
      },
      body: uninstPayload,
    });
    assert.equal(uninstRes.status, 200);
    const shopAfterUninstall = await getOrCreateShop(db, 'berlin-shop.myshopify.com');
    assert.equal(shopAfterUninstall.access_token, '');
    assert.equal(shopAfterUninstall.plan, 'free');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('VIES live mode retries once on 503 and caches subsequent identical lookups', async () => {
  clearViesCache();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return { ok: false, status: 503 };
    }
    return {
      ok: true,
      async json() {
        return {
          valid: true,
          name: 'ACME NL B.V.',
          address: 'AMSTERDAM',
          requestIdentifier: 'WAPI-LIVE-999',
        };
      },
    };
  };

  const first = await validateVatWithVies('NL820646660B01', {
    storeCountry: 'DE',
    mode: 'live',
    fetchImpl: mockFetch,
  });
  assert.equal(first.valid, true);
  assert.equal(first.companyName, 'ACME NL B.V.');
  assert.equal(calls, 2); // 1st 503 + 1 retry

  const second = await validateVatWithVies('NL820646660B01', {
    storeCountry: 'DE',
    mode: 'live',
    fetchImpl: mockFetch,
  });
  assert.equal(second.cached, true);
  assert.equal(calls, 2); // Served from TTL cache without hitting VIES again
  clearViesCache();
});

test('Rate limiter returns HTTP 429 when validation threshold is exceeded', async () => {
  const { server, db } = await createAppServer({
    dbPath: ':memory:',
    viesMode: 'mock',
    rateLimitMax: 2,
    rateLimitWindowMs: 60000,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const reqInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop: 'rate-shop.myshopify.com', vatId: 'NL123456789B01' }),
    };
    assert.equal((await fetch(`${base}/api/validate`, reqInit)).status, 200);
    assert.equal((await fetch(`${base}/api/validate`, reqInit)).status, 200);
    assert.equal((await fetch(`${base}/api/validate`, reqInit)).status, 429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('Security hardening: settings whitelist, token redaction, billing OAuth guard, and 400 on bad JSON', async () => {
  const { server, db } = await createAppServer({
    dbPath: ':memory:',
    viesMode: 'mock',
    apiKey: 'prod_key',
    apiSecret: 'prod_secret',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await updateShopSettings(db, 'sec-shop.myshopify.com', {
      access_token: 'shpat_super_secret',
      refresh_token: 'shprt_super_secret',
    });

    // Attempt mass assignment of plan & access_token via /api/settings
    const setRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop: 'sec-shop.myshopify.com',
        store_country: 'AT',
        seller_name: 'Alpine GmbH',
        plan: 'pro',
        access_token: 'hijacked',
      }),
    });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.headers.get('x-content-type-options'), 'nosniff');
    const setData = await setRes.json();
    assert.equal(setData.shop.store_country, 'AT');
    assert.equal(setData.shop.seller_name, 'Alpine GmbH');
    assert.equal(setData.shop.plan, 'free'); // Escalation blocked
    assert.equal('access_token' in setData.shop, false); // Secret stripped from response
    assert.equal('refresh_token' in setData.shop, false);

    // Billing upgrade blocked (401) when shop has no OAuth token in production mode
    const upgRes = await fetch(`${base}/api/billing/upgrade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop: 'unauthed-shop.myshopify.com' }),
    });
    assert.equal(upgRes.status, 401);

    // Malformed JSON returns 400 instead of 500
    const badJsonRes = await fetch(`${base}/api/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(badJsonRes.status, 400);

    // Static assets served from memory with Cache-Control
    const cssRes = await fetch(`${base}/assets/vatguard.css`);
    assert.equal(cssRes.status, 200);
    assert.ok((cssRes.headers.get('cache-control') || '').includes('max-age=3600'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
