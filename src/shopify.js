import crypto from 'node:crypto';
import { PRO_PRICE_USD } from './db.js';

const SHOPIFY_API_VERSION = '2025-10';

/**
 * Validates that a shop domain strictly matches *.myshopify.com
 */
export function isValidShopDomain(shop) {
  return typeof shop === 'string' && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop.trim());
}

/**
 * Timing-safe string comparison helper.
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Shopify OAuth query HMAC-SHA256 signature.
 */
export function verifyOAuthHmac(searchParams, apiSecret) {
  if (!apiSecret) return false;
  const hmac = searchParams.get('hmac');
  if (!hmac) return false;

  const entries = [];
  for (const [key, value] of searchParams.entries()) {
    if (key === 'hmac' || key === 'signature') continue;
    entries.push([key, value]);
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  const message = entries.map(([k, v]) => `${k}=${v}`).join('&');

  const digest = crypto.createHmac('sha256', apiSecret).update(message).digest('hex');
  return safeEqual(digest, hmac);
}

/**
 * Verifies Shopify App Proxy signature (for storefront widget -> /proxy/validate).
 */
export function verifyAppProxySignature(searchParams, apiSecret) {
  if (!apiSecret) return false;
  const signature = searchParams.get('signature');
  if (!signature) return false;

  const entries = [];
  for (const [key, value] of searchParams.entries()) {
    if (key === 'signature') continue;
    entries.push(`${key}=${value}`);
  }
  entries.sort();
  const message = entries.join('');

  const digest = crypto.createHmac('sha256', apiSecret).update(message).digest('hex');
  return safeEqual(digest, signature);
}

/**
 * Verifies Shopify Webhook X-Shopify-Hmac-Sha256 header against raw body bytes.
 */
export function verifyWebhookHmac(rawBody, hmacHeader, apiSecret) {
  if (!apiSecret || !hmacHeader) return false;
  const digest = crypto.createHmac('sha256', apiSecret).update(rawBody).digest('base64');
  return safeEqual(digest, hmacHeader);
}

/**
 * Builds the Shopify OAuth authorization URL.
 */
export function buildOAuthUrl({ shop, apiKey, scopes, redirectUri, state }) {
  const url = new URL(`https://${shop}/admin/oauth/authorize`);
  url.searchParams.set('client_id', apiKey);
  url.searchParams.set('scope', scopes);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

/**
 * Exchanges an OAuth authorization code for an expiring offline Admin API access token + refresh token.
 */
export async function exchangeOAuthToken({ shop, code, apiKey, apiSecret }) {
  const body = new URLSearchParams({
    client_id: apiKey,
    client_secret: apiSecret,
    code,
    expiring: '1',
  });
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Shopify token exchange failed (${res.status}): ${errText}`);
  }
  return res.json();
}

/**
 * Refreshes an expiring offline Admin API access token using the stored refresh token.
 * Note: Shopify rotates the refresh token on every call — callers must persist both tokens immediately.
 */
export async function refreshOAuthToken({ shop, refreshToken, apiKey, apiSecret }) {
  const body = new URLSearchParams({
    client_id: apiKey,
    client_secret: apiSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Shopify token refresh failed (${res.status}): ${errText}`);
  }
  return res.json();
}

/**
 * Calls Shopify Admin GraphQL API.
 */
async function shopifyGraphQL(shop, accessToken, query, variables = {}) {
  const res = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    throw new Error(`Shopify GraphQL error (${res.status})`);
  }
  return res.json();
}

/**
 * Creates a $14.99/mo Pro subscription with a 7-day free trial via Shopify Billing API.
 */
export async function createProSubscription({ shop, accessToken, returnUrl, test = false }) {
  const mutation = `
    mutation AppSubscriptionCreate($name: String!, $returnUrl: URL!, $test: Boolean!, $amount: Decimal!) {
      appSubscriptionCreate(
        name: $name
        returnUrl: $returnUrl
        test: $test
        trialDays: 7
        lineItems: [{
          plan: {
            appRecurringPricingDetails: {
              price: { amount: $amount, currencyCode: USD }
              interval: EVERY_30_DAYS
            }
          }
        }]
      ) {
        confirmationUrl
        appSubscription { id status }
        userErrors { field message }
      }
    }
  `;

  const result = await shopifyGraphQL(shop, accessToken, mutation, {
    name: 'VatGuard Pro — Unlimited EU VIES & CSV Export',
    returnUrl,
    test,
    amount: PRO_PRICE_USD,
  });

  const payload = result?.data?.appSubscriptionCreate;
  if (payload?.userErrors?.length) {
    throw new Error(payload.userErrors.map((e) => e.message).join('; '));
  }
  return payload;
}

/**
 * Checks whether the shop currently has an ACTIVE Shopify app subscription.
 */
export async function hasActiveProSubscription({ shop, accessToken }) {
  if (!accessToken) return false;
  const query = `
    query ActiveAppSubscriptions {
      currentAppInstallation {
        activeSubscriptions {
          id
          name
          status
          test
        }
      }
    }
  `;
  const result = await shopifyGraphQL(shop, accessToken, query);
  const subs = result?.data?.currentAppInstallation?.activeSubscriptions || [];
  return subs.some((s) => String(s.status || '').toUpperCase() === 'ACTIVE');
}

/**
 * Marks a Shopify customer as tax-exempt and tags them with their validated EU VAT ID.
 */
export async function applyCustomerTaxExempt({ shop, accessToken, customerId, vatId }) {
  if (!accessToken || !customerId) return null;
  const gid = String(customerId).startsWith('gid://')
    ? customerId
    : `gid://shopify/Customer/${customerId}`;

  const mutation = `
    mutation CustomerTaxExempt($input: CustomerInput!) {
      customerUpdate(input: $input) {
        customer { id taxExempt tags }
        userErrors { field message }
      }
    }
  `;

  return shopifyGraphQL(shop, accessToken, mutation, {
    input: {
      id: gid,
      taxExempt: true,
      tags: ['eu-vat-verified', `vat:${vatId}`],
    },
  });
}
