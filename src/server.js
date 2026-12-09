import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initDatabase,
  getOrCreateShop,
  updateShopSettings,
  getMonthlyUsage,
  canPerformCheck,
  recordVatCheck,
  listVatChecks,
  getVatCheckById,
  exportVatChecksCsv,
  redactCustomerData,
  redactShopData,
  FREE_MONTHLY_LIMIT,
} from './db.js';
import { validateVatWithVies } from './vies.js';
import {
  isValidShopDomain,
  verifyOAuthHmac,
  verifyAppProxySignature,
  verifyWebhookHmac,
  buildOAuthUrl,
  exchangeOAuthToken,
  refreshOAuthToken,
  createProSubscription,
  hasActiveProSubscription,
  applyCustomerTaxExempt,
} from './shopify.js';
import { renderDashboardHtml, renderPrivacyHtml } from './dashboard.js';
import { buildReverseChargePdf, renderReverseChargeInvoiceHtml } from './invoice.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_ASSETS_DIR = path.resolve(__dirname, '../extensions/vat-cart-widget/assets');
const STATIC_ASSETS = new Map([
  [
    '/assets/vatguard.css',
    {
      contentType: 'text/css; charset=utf-8',
      body: fs.readFileSync(path.join(EXT_ASSETS_DIR, 'vatguard.css'), 'utf8'),
    },
  ],
  [
    '/assets/vatguard.js',
    {
      contentType: 'application/javascript; charset=utf-8',
      body: fs.readFileSync(path.join(EXT_ASSETS_DIR, 'vatguard.js'), 'utf8'),
    },
  ],
]);

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function sanitizeShop(shop) {
  if (!shop) return null;
  const { access_token: _at, refresh_token: _rt, token_expires_at: _exp, ...safe } = shop;
  return safe;
}

function buildUsageSummary(shop, used) {
  if (shop.plan === 'pro') {
    return { allowed: true, used, limit: null, plan: 'pro' };
  }
  return {
    allowed: used < FREE_MONTHLY_LIMIT,
    used,
    limit: FREE_MONTHLY_LIMIT,
    plan: 'free',
  };
}

function renderWidgetPreviewHtml(shopDomain) {
  const safeShop = String(shopDomain || 'vatguard-test.myshopify.com').replace(/[^a-z0-9.-]/gi, '');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>VatGuard — Storefront Cart Widget Preview (DE / EN / FR / NL)</title>
  <link rel="stylesheet" href="/assets/vatguard.css" />
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f3f4f6; color: #111827; padding: 32px 16px; }
    .shell { max-width: 960px; margin: 0 auto; display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 24px; align-items: start; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 24px; box-shadow: 0 4px 16px rgba(0,0,0,0.04); }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { color: #6b7280; font-size: 13px; margin: 0 0 18px; }
    .item { display: flex; justify-content: space-between; align-items: center; padding: 14px 0; border-bottom: 1px solid #f1f5f9; font-size: 14px; }
    .item strong { display: block; font-size: 15px; }
    .item small { color: #6b7280; }
    .totals { margin-top: 16px; font-size: 14px; }
    .totals .row { display: flex; justify-content: space-between; padding: 6px 0; }
    .totals .grand { font-size: 17px; font-weight: 700; border-top: 1px solid #e5e7eb; padding-top: 10px; margin-top: 6px; }
    .checkout-btn { width: 100%; margin-top: 16px; padding: 13px; border: none; border-radius: 10px; background: #111827; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
    .lang-bar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
    .lang-btn { padding: 6px 12px; border: 1px solid #d1d5db; border-radius: 8px; background: #fff; font-size: 13px; font-weight: 600; cursor: pointer; }
    .lang-btn.active { background: #008060; color: #fff; border-color: #008060; }
    @media (max-width: 780px) { .shell { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="shell">
    <div class="card">
      <h1>Your Cart — B2B Wholesale Order</h1>
      <p class="sub">Storefront Theme App Extension Preview (${safeShop})</p>
      <div class="item">
        <div><strong>Espresso Machine Pro X2 (Commercial)</strong><small>SKU: ESP-PRO-X2 · Qty 2</small></div>
        <div>€1,800.00</div>
      </div>
      <div class="item">
        <div><strong>Stainless Steel Milk Pitcher Set (12x)</strong><small>SKU: PITCH-12 · Qty 1</small></div>
        <div>€200.00</div>
      </div>

      <div class="lang-bar" role="group" aria-label="Language Preset">
        <button class="lang-btn active" data-set-lang="de">DE (Deutsch)</button>
        <button class="lang-btn" data-set-lang="en">EN (English)</button>
        <button class="lang-btn" data-set-lang="fr">FR (Français)</button>
        <button class="lang-btn" data-set-lang="nl">NL (Nederlands)</button>
      </div>

      <div
        id="preview-widget"
        class="vatguard-box"
        style="--vg-accent: #008060;"
        data-vatguard-widget
        data-lang="de"
        data-preview="true"
        data-proxy-url="/api/validate"
      >
        <div class="vatguard-header">
          <label class="vatguard-label" id="vg-label" for="vatguard-input-preview">
            EU-Geschäftskunde? USt-IdNr. eingeben (0 % Reverse Charge)
          </label>
          <span class="vatguard-badge" data-vatguard-badge hidden>EU VIES</span>
        </div>
        <div class="vatguard-row">
          <input
            id="vatguard-input-preview"
            class="vatguard-input"
            type="text"
            placeholder="z. B. DE123456789 oder NL820646660B01"
            autocomplete="off"
            spellcheck="false"
          />
          <button type="button" class="vatguard-btn" id="vg-btn" data-vatguard-submit>
            USt-IdNr. prüfen
          </button>
        </div>
        <p class="vatguard-hint" id="vg-hint">Sofortige Live-Prüfung über das offizielle EU-VIES-System.</p>
        <div class="vatguard-status" data-vatguard-status aria-live="polite"></div>
      </div>
    </div>

    <div class="card">
      <h1>Order Summary</h1>
      <p class="sub">Automatic EU Reverse Charge calculation</p>
      <div class="totals">
        <div class="row"><span>Subtotal (Net)</span><span>€2,000.00</span></div>
        <div class="row"><span>EU VAT (19% DE)</span><span id="vat-line">€380.00</span></div>
        <div class="row grand"><span>Total</span><span id="total-line">€2,380.00</span></div>
      </div>
      <button class="checkout-btn" type="button">Proceed to Checkout</button>
    </div>
  </div>

  <script src="/assets/vatguard.js"></script>
  <script>
    const PRESETS = {
      de: { label: 'EU-Geschäftskunde? USt-IdNr. eingeben (0 % Reverse Charge)', placeholder: 'z. B. DE123456789 oder NL820646660B01', btn: 'USt-IdNr. prüfen', hint: 'Sofortige Live-Prüfung über das offizielle EU-VIES-System.' },
      en: { label: 'EU Business Customer? Enter VAT ID (0% Reverse Charge)', placeholder: 'e.g. NL820646660B01 or DE123456789', btn: 'Verify VAT', hint: 'Instant live verification via the official EU VIES database.' },
      fr: { label: 'Client B2B UE ? Saisissez votre n° de TVA (Autoliquidation 0 %)', placeholder: 'ex. FR12345678901 ou DE123456789', btn: 'Vérifier la TVA', hint: 'Vérification en direct via la base officielle VIES de l’UE.' },
      nl: { label: 'EU Zakelijke klant? Vul uw btw-nummer in (0% btw verlegd)', placeholder: 'bijv. NL820646660B01 of DE123456789', btn: 'Btw controleren', hint: 'Directe live-controle via het officiële EU VIES-systeem.' },
    };
    const widget = document.getElementById('preview-widget');
    document.querySelectorAll('[data-set-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lang = btn.getAttribute('data-set-lang');
        const p = PRESETS[lang];
        widget.setAttribute('data-lang', lang);
        document.getElementById('vg-label').textContent = p.label;
        document.getElementById('vatguard-input-preview').placeholder = p.placeholder;
        document.getElementById('vg-btn').textContent = p.btn;
        document.getElementById('vg-hint').textContent = p.hint;
        document.querySelectorAll('[data-set-lang]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    const observer = new MutationObserver(() => {
      const badge = widget.querySelector('[data-vatguard-badge]');
      const isExempt = badge && !badge.hidden && badge.textContent.includes('0');
      document.getElementById('vat-line').textContent = isExempt ? '€0.00 (0% Reverse Charge)' : '€380.00';
      document.getElementById('total-line').textContent = isExempt ? '€2,000.00' : '€2,380.00';
    });
    observer.observe(widget, { subtree: true, attributes: true, childList: true });
  </script>
</body>
</html>`;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    ...extraHeaders,
  });
  res.end(html);
}

async function readRawBody(req, maxBytes = 256 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request body too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON payload.');
    err.statusCode = 400;
    throw err;
  }
}

export async function createAppServer(config = {}) {
  const db = await initDatabase({
    dbPath: config.dbPath || process.env.DB_PATH || './data/vatguard.sqlite',
    tursoUrl: config.tursoUrl,
    tursoAuthToken: config.tursoAuthToken,
  });

  const appUrl = (config.appUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const apiKey = config.apiKey ?? process.env.SHOPIFY_API_KEY ?? '';
  const apiSecret = config.apiSecret ?? process.env.SHOPIFY_API_SECRET ?? '';
  const scopes =
    config.scopes ||
    process.env.SHOPIFY_SCOPES ||
    'read_customers,write_customers,read_orders,write_orders,write_app_proxy';
  const viesMode = config.viesMode || process.env.VIES_MODE || 'live';
  const billingTest =
    config.billingTest ?? (process.env.BILLING_TEST === 'true' || viesMode === 'mock');
  const defaultDemoShop = config.defaultDemoShop || process.env.DEFAULT_DEMO_SHOP || 'demo-store.myshopify.com';

  const oauthStates = new Map();
  const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
  const rateBuckets = new Map();
  const rateLimitMax = config.rateLimitMax ?? 30;
  const rateLimitWindowMs = config.rateLimitWindowMs ?? 60 * 1000;

  function setOAuthState(shopDomain, state) {
    const now = Date.now();
    for (const [k, v] of oauthStates.entries()) {
      if (now > v.expiresAt) oauthStates.delete(k);
    }
    oauthStates.set(shopDomain.toLowerCase(), { state, expiresAt: now + OAUTH_STATE_TTL_MS });
  }

  function consumeOAuthState(shopDomain, state) {
    const key = shopDomain.toLowerCase();
    const entry = oauthStates.get(key);
    oauthStates.delete(key);
    return Boolean(entry && entry.state === state && Date.now() <= entry.expiresAt);
  }

  function checkRateLimit(req) {
    const ip =
      String(req.headers['x-forwarded-for'] || '')
        .split(',')[0]
        .trim() ||
      req.socket?.remoteAddress ||
      'unknown';
    const now = Date.now();
    const bucket = (rateBuckets.get(ip) || []).filter((ts) => now - ts < rateLimitWindowMs);
    if (bucket.length >= rateLimitMax) {
      rateBuckets.set(ip, bucket);
      return false;
    }
    bucket.push(now);
    rateBuckets.set(ip, bucket);
    if (rateBuckets.size > 2000) {
      const oldestIp = rateBuckets.keys().next().value;
      if (oldestIp) rateBuckets.delete(oldestIp);
    }
    return true;
  }

  async function getValidAccessToken(shop) {
    if (!shop?.access_token) return '';
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      shop.refresh_token &&
      shop.token_expires_at &&
      shop.token_expires_at - 60 <= nowSec &&
      apiKey &&
      apiSecret
    ) {
      const refreshed = await refreshOAuthToken({
        shop: shop.shop,
        refreshToken: shop.refresh_token,
        apiKey,
        apiSecret,
      });
      const nextExpiresAt = refreshed.expires_in
        ? Math.floor(Date.now() / 1000) + Number(refreshed.expires_in)
        : 0;
      await updateShopSettings(db, shop.shop, {
        access_token: refreshed.access_token || shop.access_token,
        refresh_token: refreshed.refresh_token || shop.refresh_token,
        token_expires_at: nextExpiresAt,
      });
      return refreshed.access_token || shop.access_token;
    }
    return shop.access_token;
  }

  async function handleValidate(shopDomain, body, isProxy = false) {
    const shop = await getOrCreateShop(db, shopDomain);
    const usage = await canPerformCheck(db, shop.shop);

    if (!usage.allowed) {
      return {
        status: 402,
        payload: {
          error: `Monthly Free plan limit (${usage.limit} VIES checks) reached. Upgrade to Pro ($14.99/mo) for unlimited checks.`,
          upgradeRequired: true,
          usage,
        },
      };
    }

    const result = await validateVatWithVies(body.vatId, {
      storeCountry: shop.store_country,
      requesterVatId: shop.requester_vat_id,
      mode: viesMode,
    });

    let savedCheck = null;
    if (result.formatValid && !result.viesUnavailable) {
      savedCheck = await recordVatCheck(db, shop.shop, {
        ...result,
        customerEmail: body.customerEmail || '',
        orderId: body.orderId || '',
      });
    }

    if (
      isProxy &&
      result.valid &&
      result.reverseChargeEligible &&
      shop.auto_tax_exempt &&
      shop.access_token &&
      body.customerId
    ) {
      try {
        const accessToken = await getValidAccessToken(shop);
        await applyCustomerTaxExempt({
          shop: shop.shop,
          accessToken,
          customerId: body.customerId,
          vatId: result.vatId,
        });
      } catch {
        // Non-fatal: cart attributes still carry validated VAT ID + Consultation Number
      }
    }

    return {
      status: 200,
      payload: {
        ...result,
        checkId: savedCheck?.id || null,
        usage: await canPerformCheck(db, shop.shop),
      },
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method || 'GET';

      // Health check
      if (method === 'GET' && pathname === '/health') {
        return sendJson(res, 200, { ok: true, service: 'vatguard-shopify', viesMode, dbBackend: db.backend });
      }

      // Mandatory Privacy Policy page for Shopify App Store
      if (method === 'GET' && pathname === '/privacy') {
        return sendHtml(res, 200, renderPrivacyHtml());
      }

      // Live Storefront Cart Widget Preview (DE / EN / FR / NL)
      if (method === 'GET' && pathname === '/widget-preview') {
        const shopParam = url.searchParams.get('shop') || defaultDemoShop;
        return sendHtml(res, 200, renderWidgetPreviewHtml(shopParam));
      }

      if (method === 'GET' && STATIC_ASSETS.has(pathname)) {
        const asset = STATIC_ASSETS.get(pathname);
        res.writeHead(200, {
          ...BASE_SECURITY_HEADERS,
          'Content-Type': asset.contentType,
          'Cache-Control': 'public, max-age=3600',
          'Content-Length': Buffer.byteLength(asset.body),
        });
        return res.end(asset.body);
      }

      // Admin Dashboard
      if (method === 'GET' && pathname === '/') {
        const explicitShop = url.searchParams.get('shop');
        const shopParam = explicitShop || defaultDemoShop;
        const shop = await getOrCreateShop(db, shopParam);

        // When launched from Shopify without a stored Admin API token, start OAuth automatically
        if (
          apiKey &&
          apiSecret &&
          explicitShop &&
          url.searchParams.has('hmac') &&
          isValidShopDomain(explicitShop) &&
          !shop.access_token
        ) {
          if (!verifyOAuthHmac(url.searchParams, apiSecret)) {
            return sendJson(res, 403, { error: 'Invalid Shopify HMAC signature.' });
          }
          res.writeHead(302, { Location: `/auth?shop=${encodeURIComponent(explicitShop)}` });
          return res.end();
        }

        const [usedCount, checks] = await Promise.all([
          getMonthlyUsage(db, shop.shop),
          listVatChecks(db, shop.shop, 50),
        ]);
        const usage = buildUsageSummary(shop, usedCount);
        const billingStatus = url.searchParams.get('billing') || '';
        const extraHeaders = isValidShopDomain(shop.shop)
          ? { 'Content-Security-Policy': `frame-ancestors https://${shop.shop} https://admin.shopify.com;` }
          : {};
        return sendHtml(
          res,
          200,
          renderDashboardHtml({ shop, usage, checks, viesMode, billingStatus }),
          extraHeaders
        );
      }

      // Shopify OAuth start
      if (method === 'GET' && pathname === '/auth') {
        const shop = url.searchParams.get('shop') || '';
        if (!isValidShopDomain(shop)) {
          return sendJson(res, 400, { error: 'Invalid shop domain.' });
        }
        if (!apiKey || !apiSecret) {
          return sendJson(res, 500, { error: 'SHOPIFY_API_KEY / SHOPIFY_API_SECRET not configured.' });
        }
        const state = crypto.randomBytes(16).toString('hex');
        setOAuthState(shop, state);
        const redirectUrl = buildOAuthUrl({
          shop,
          apiKey,
          scopes,
          redirectUri: `${appUrl}/auth/callback`,
          state,
        });
        res.writeHead(302, { Location: redirectUrl });
        return res.end();
      }

      // Shopify OAuth callback
      if (method === 'GET' && pathname === '/auth/callback') {
        const shop = (url.searchParams.get('shop') || '').toLowerCase();
        const code = url.searchParams.get('code') || '';
        const state = url.searchParams.get('state') || '';

        if (!isValidShopDomain(shop) || !code) {
          return sendJson(res, 400, { error: 'Missing required OAuth parameters.' });
        }
        if (!consumeOAuthState(shop, state)) {
          return sendJson(res, 403, { error: 'Invalid or expired OAuth state.' });
        }
        if (!verifyOAuthHmac(url.searchParams, apiSecret)) {
          return sendJson(res, 403, { error: 'Invalid OAuth HMAC signature.' });
        }

        const tokenData = await exchangeOAuthToken({ shop, code, apiKey, apiSecret });
        const tokenExpiresAt = tokenData.expires_in
          ? Math.floor(Date.now() / 1000) + Number(tokenData.expires_in)
          : 0;
        await updateShopSettings(db, shop, {
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token || '',
          token_expires_at: tokenExpiresAt,
        });
        res.writeHead(302, { Location: `/?shop=${encodeURIComponent(shop)}` });
        return res.end();
      }

      // Billing callback after merchant approves or declines subscription
      if (method === 'GET' && pathname === '/billing/callback') {
        const shopDomain = url.searchParams.get('shop') || defaultDemoShop;
        const shop = await getOrCreateShop(db, shopDomain);
        let active = true;
        if (shop.access_token) {
          const accessToken = await getValidAccessToken(shop);
          active = await hasActiveProSubscription({
            shop: shop.shop,
            accessToken,
          });
        }
        await updateShopSettings(db, shop.shop, { plan: active ? 'pro' : 'free' });
        const suffix = active ? '&billing=active' : '&billing=declined';
        res.writeHead(302, { Location: `/?shop=${encodeURIComponent(shop.shop)}${suffix}` });
        return res.end();
      }

      // Admin API: Validate VAT ID
      if (method === 'POST' && pathname === '/api/validate') {
        if (!checkRateLimit(req)) {
          return sendJson(res, 429, { error: 'Too many validation requests. Please wait a minute and try again.' });
        }
        const body = await readJsonBody(req);
        const shopDomain = body.shop || defaultDemoShop;
        const { status, payload } = await handleValidate(shopDomain, body, false);
        return sendJson(res, status, payload);
      }

      // Storefront App Proxy: /apps/vatguard/validate -> /proxy/validate
      if (method === 'POST' && pathname === '/proxy/validate') {
        if (!checkRateLimit(req)) {
          return sendJson(res, 429, { error: 'Too many validation requests. Please wait a minute and try again.' });
        }
        if (apiSecret && !verifyAppProxySignature(url.searchParams, apiSecret)) {
          return sendJson(res, 403, { error: 'Invalid Shopify App Proxy signature.' });
        }
        const shopDomain = url.searchParams.get('shop') || defaultDemoShop;
        const body = await readJsonBody(req);
        const { status, payload } = await handleValidate(shopDomain, body, true);
        return sendJson(res, status, payload);
      }

      // Admin API: Update Settings (strictly whitelisted fields; never exposes tokens)
      if (method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const shopDomain = body.shop || defaultDemoShop;
        const safeUpdates = {};
        if (typeof body.store_country === 'string') safeUpdates.store_country = body.store_country;
        if (typeof body.requester_vat_id === 'string') safeUpdates.requester_vat_id = body.requester_vat_id;
        if (typeof body.seller_name === 'string') safeUpdates.seller_name = body.seller_name;
        if (typeof body.seller_address === 'string') safeUpdates.seller_address = body.seller_address;
        if (typeof body.widget_heading === 'string') safeUpdates.widget_heading = body.widget_heading;
        if (typeof body.widget_placeholder === 'string') safeUpdates.widget_placeholder = body.widget_placeholder;
        if (typeof body.auto_tax_exempt === 'boolean') safeUpdates.auto_tax_exempt = body.auto_tax_exempt;

        const updated = await updateShopSettings(db, shopDomain, safeUpdates);
        return sendJson(res, 200, { ok: true, shop: sanitizeShop(updated) });
      }

      // Admin API: List checks
      if (method === 'GET' && pathname === '/api/checks') {
        const shopDomain = url.searchParams.get('shop') || defaultDemoShop;
        return sendJson(res, 200, {
          checks: await listVatChecks(db, shopDomain, 100),
          usage: await canPerformCheck(db, shopDomain),
        });
      }

      // Admin API: Export CSV for Steuerberater / Accountant
      if (method === 'GET' && pathname === '/api/checks.csv') {
        const shopDomain = url.searchParams.get('shop') || defaultDemoShop;
        const csv = await exportVatChecksCsv(db, shopDomain);
        const filename = `vatguard-audit-${shopDomain.replace(/[^a-z0-9.-]/gi, '_')}.csv`;
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': Buffer.byteLength(csv),
        });
        return res.end(csv);
      }

      // Admin API: Download official Reverse Charge VIES Proof PDF (A4)
      const pdfMatch = method === 'GET' && pathname.match(/^\/api\/checks\/(\d+)\/certificate\.pdf$/);
      if (pdfMatch) {
        const shopDomain = url.searchParams.get('shop') || defaultDemoShop;
        const shop = await getOrCreateShop(db, shopDomain);
        const check = await getVatCheckById(db, shop.shop, pdfMatch[1]);
        if (!check) {
          return sendJson(res, 404, { error: 'VAT check record not found.' });
        }
        const pdfBuffer = buildReverseChargePdf({ shop, check });
        const safeVat = String(check.vat_id || check.id).replace(/[^a-z0-9_-]/gi, '');
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="vatguard-proof-${safeVat}-VG${check.id}.pdf"`,
          'Content-Length': pdfBuffer.length,
        });
        return res.end(pdfBuffer);
      }

      // Admin API: Printable Reverse Charge Proof & Invoice HTML view
      const invMatch = method === 'GET' && pathname.match(/^\/api\/checks\/(\d+)\/invoice$/);
      if (invMatch) {
        const shopDomain = url.searchParams.get('shop') || defaultDemoShop;
        const shop = await getOrCreateShop(db, shopDomain);
        const check = await getVatCheckById(db, shop.shop, invMatch[1]);
        if (!check) {
          return sendJson(res, 404, { error: 'VAT check record not found.' });
        }
        return sendHtml(res, 200, renderReverseChargeInvoiceHtml({ shop, check }));
      }

      // Admin API: Upgrade to Pro ($14.99/mo via Shopify Billing API)
      if (method === 'POST' && pathname === '/api/billing/upgrade') {
        const body = await readJsonBody(req);
        const shop = await getOrCreateShop(db, body.shop || defaultDemoShop);
        if (!shop.access_token) {
          if (!apiKey || !apiSecret) {
            // Pure local demo mode (no Shopify credentials configured)
            await updateShopSettings(db, shop.shop, { plan: 'pro' });
            return sendJson(res, 200, { upgraded: true, mode: 'demo' });
          }
          return sendJson(res, 401, { error: 'Shop must complete Shopify OAuth before upgrading to Pro.' });
        }
        const accessToken = await getValidAccessToken(shop);
        const sub = await createProSubscription({
          shop: shop.shop,
          accessToken,
          returnUrl: `${appUrl}/billing/callback?shop=${encodeURIComponent(shop.shop)}`,
          test: billingTest,
        });
        return sendJson(res, 200, { confirmationUrl: sub.confirmationUrl });
      }

      // Mandatory Shopify GDPR compliance webhooks
      if (method === 'POST' && pathname.startsWith('/webhooks/gdpr')) {
        const rawBody = await readRawBody(req);
        const hmacHeader = req.headers['x-shopify-hmac-sha256'];
        if (apiSecret && !verifyWebhookHmac(rawBody, hmacHeader, apiSecret)) {
          return sendJson(res, 401, { error: 'Invalid webhook HMAC.' });
        }
        const topic = String(req.headers['x-shopify-topic'] || '').toLowerCase();
        const payload = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};
        const shopDomain = payload.shop_domain || '';

        if (topic === 'customers/redact') {
          await redactCustomerData(db, shopDomain, payload.customer?.email || '');
        } else if (topic === 'shop/redact') {
          await redactShopData(db, shopDomain);
        } else if (topic === 'app/uninstalled' && shopDomain) {
          await updateShopSettings(db, shopDomain, {
            access_token: '',
            refresh_token: '',
            token_expires_at: 0,
            plan: 'free',
          });
        }
        // customers/data_request acknowledged with 200 OK
        return sendJson(res, 200, { ok: true, topic });
      }

      // App uninstalled webhook
      if (method === 'POST' && pathname === '/webhooks/app-uninstalled') {
        const rawBody = await readRawBody(req);
        const hmacHeader = req.headers['x-shopify-hmac-sha256'];
        if (apiSecret && !verifyWebhookHmac(rawBody, hmacHeader, apiSecret)) {
          return sendJson(res, 401, { error: 'Invalid webhook HMAC.' });
        }
        const payload = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};
        const shopDomain = payload.myshopify_domain || payload.domain || payload.shop_domain || '';
        if (shopDomain) {
          await updateShopSettings(db, shopDomain, {
            access_token: '',
            refresh_token: '',
            token_expires_at: 0,
            plan: 'free',
          });
        }
        return sendJson(res, 200, { ok: true, topic: 'app/uninstalled' });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = Number(err?.statusCode) || 500;
      return sendJson(res, status, { error: err.message || 'Internal server error' });
    }
  });

  return { server, db };
}

// Run directly when invoked via `node src/server.js`
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 3000);
  const { server, db } = await createAppServer();
  server.listen(port, () => {
    console.log(`VatGuard Shopify App running on http://localhost:${port} (db: ${db.backend})`);
  });
}
