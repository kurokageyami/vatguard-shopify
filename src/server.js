import http from 'node:http';
import crypto from 'node:crypto';
import {
  initDatabase,
  getOrCreateShop,
  updateShopSettings,
  canPerformCheck,
  recordVatCheck,
  listVatChecks,
  exportVatChecksCsv,
  redactCustomerData,
  redactShopData,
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

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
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
  return JSON.parse(raw.toString('utf8'));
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

    if (result.formatValid && !result.viesUnavailable) {
      await recordVatCheck(db, shop.shop, {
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

        const usage = await canPerformCheck(db, shop.shop);
        const checks = await listVatChecks(db, shop.shop, 50);
        const extraHeaders = isValidShopDomain(shop.shop)
          ? { 'Content-Security-Policy': `frame-ancestors https://${shop.shop} https://admin.shopify.com;` }
          : {};
        return sendHtml(res, 200, renderDashboardHtml({ shop, usage, checks, viesMode }), extraHeaders);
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
        oauthStates.set(shop.toLowerCase(), state);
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
        if (oauthStates.get(shop) !== state) {
          return sendJson(res, 403, { error: 'Invalid OAuth state.' });
        }
        if (!verifyOAuthHmac(url.searchParams, apiSecret)) {
          return sendJson(res, 403, { error: 'Invalid OAuth HMAC signature.' });
        }

        oauthStates.delete(shop);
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
        const body = await readJsonBody(req);
        const shopDomain = body.shop || defaultDemoShop;
        const { status, payload } = await handleValidate(shopDomain, body, false);
        return sendJson(res, status, payload);
      }

      // Storefront App Proxy: /apps/vatguard/validate -> /proxy/validate
      if (method === 'POST' && pathname === '/proxy/validate') {
        if (apiSecret && !verifyAppProxySignature(url.searchParams, apiSecret)) {
          return sendJson(res, 403, { error: 'Invalid Shopify App Proxy signature.' });
        }
        const shopDomain = url.searchParams.get('shop') || defaultDemoShop;
        const body = await readJsonBody(req);
        const { status, payload } = await handleValidate(shopDomain, body, true);
        return sendJson(res, status, payload);
      }

      // Admin API: Update Settings
      if (method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const shopDomain = body.shop || defaultDemoShop;
        const updated = await updateShopSettings(db, shopDomain, body);
        return sendJson(res, 200, { ok: true, shop: updated });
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

      // Admin API: Upgrade to Pro ($14.99/mo via Shopify Billing API)
      if (method === 'POST' && pathname === '/api/billing/upgrade') {
        const body = await readJsonBody(req);
        const shop = await getOrCreateShop(db, body.shop || defaultDemoShop);
        if (!shop.access_token) {
          // Local demo mode: activate Pro directly for testing
          await updateShopSettings(db, shop.shop, { plan: 'pro' });
          return sendJson(res, 200, { upgraded: true, mode: 'demo' });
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
      return sendJson(res, 500, { error: err.message || 'Internal server error' });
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
