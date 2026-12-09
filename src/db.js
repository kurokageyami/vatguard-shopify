import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const FREE_MONTHLY_LIMIT = 10;
export const PRO_PRICE_USD = 14.99;

export function initDatabase(dbPath = process.env.DB_PATH || './data/vatguard.sqlite') {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS shops (
      shop TEXT PRIMARY KEY,
      access_token TEXT NOT NULL DEFAULT '',
      refresh_token TEXT NOT NULL DEFAULT '',
      token_expires_at INTEGER NOT NULL DEFAULT 0,
      store_country TEXT NOT NULL DEFAULT 'DE',
      requester_vat_id TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'free',
      auto_tax_exempt INTEGER NOT NULL DEFAULT 1,
      widget_heading TEXT NOT NULL DEFAULT 'EU Business Customer? Enter VAT ID',
      widget_placeholder TEXT NOT NULL DEFAULT 'e.g. DE123456789',
      installed_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vat_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop TEXT NOT NULL,
      vat_id TEXT NOT NULL,
      country_code TEXT NOT NULL,
      is_valid INTEGER NOT NULL DEFAULT 0,
      reverse_charge_eligible INTEGER NOT NULL DEFAULT 0,
      company_name TEXT NOT NULL DEFAULT '',
      company_address TEXT NOT NULL DEFAULT '',
      consultation_number TEXT NOT NULL DEFAULT '',
      customer_email TEXT NOT NULL DEFAULT '',
      order_id TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'vies_live',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_vat_checks_shop_created
      ON vat_checks (shop, created_at DESC);
  `);

  // Safe schema migration for existing SQLite databases
  const cols = db.prepare('PRAGMA table_info(shops)').all().map((c) => c.name);
  if (!cols.includes('refresh_token')) {
    db.exec("ALTER TABLE shops ADD COLUMN refresh_token TEXT NOT NULL DEFAULT '';");
  }
  if (!cols.includes('token_expires_at')) {
    db.exec('ALTER TABLE shops ADD COLUMN token_expires_at INTEGER NOT NULL DEFAULT 0;');
  }

  return db;
}

export function getOrCreateShop(db, shopDomain) {
  const normalized = String(shopDomain || '').trim().toLowerCase();
  let row = db.prepare('SELECT * FROM shops WHERE shop = ?').get(normalized);
  if (!row) {
    db.prepare('INSERT INTO shops (shop) VALUES (?)').run(normalized);
    row = db.prepare('SELECT * FROM shops WHERE shop = ?').get(normalized);
  }
  return row;
}

export function updateShopSettings(db, shopDomain, updates) {
  const shop = getOrCreateShop(db, shopDomain);
  const next = {
    access_token: updates.access_token ?? shop.access_token,
    refresh_token: updates.refresh_token ?? shop.refresh_token ?? '',
    token_expires_at:
      typeof updates.token_expires_at === 'number'
        ? updates.token_expires_at
        : Number(shop.token_expires_at || 0),
    store_country: (updates.store_country ?? shop.store_country).toUpperCase().slice(0, 2),
    requester_vat_id: String(updates.requester_vat_id ?? shop.requester_vat_id).trim().toUpperCase(),
    plan: updates.plan === 'pro' ? 'pro' : updates.plan === 'free' ? 'free' : shop.plan,
    auto_tax_exempt:
      typeof updates.auto_tax_exempt === 'boolean'
        ? updates.auto_tax_exempt
          ? 1
          : 0
        : shop.auto_tax_exempt,
    widget_heading: String(updates.widget_heading ?? shop.widget_heading).trim().slice(0, 120),
    widget_placeholder: String(updates.widget_placeholder ?? shop.widget_placeholder).trim().slice(0, 80),
  };

  db.prepare(`
    UPDATE shops
    SET access_token = ?,
        refresh_token = ?,
        token_expires_at = ?,
        store_country = ?,
        requester_vat_id = ?,
        plan = ?,
        auto_tax_exempt = ?,
        widget_heading = ?,
        widget_placeholder = ?,
        updated_at = datetime('now')
    WHERE shop = ?
  `).run(
    next.access_token,
    next.refresh_token,
    next.token_expires_at,
    next.store_country,
    next.requester_vat_id,
    next.plan,
    next.auto_tax_exempt,
    next.widget_heading,
    next.widget_placeholder,
    shop.shop
  );

  return getOrCreateShop(db, shop.shop);
}

export function getMonthlyUsage(db, shopDomain) {
  const row = db
    .prepare(`
      SELECT COUNT(*) AS count
      FROM vat_checks
      WHERE shop = ?
        AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')
    `)
    .get(String(shopDomain || '').trim().toLowerCase());
  return Number(row?.count || 0);
}

export function canPerformCheck(db, shopDomain) {
  const shop = getOrCreateShop(db, shopDomain);
  const used = getMonthlyUsage(db, shop.shop);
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

export function recordVatCheck(db, shopDomain, check) {
  const shop = String(shopDomain || '').trim().toLowerCase();
  const stmt = db.prepare(`
    INSERT INTO vat_checks (
      shop, vat_id, country_code, is_valid, reverse_charge_eligible,
      company_name, company_address, consultation_number,
      customer_email, order_id, source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    shop,
    String(check.vatId || ''),
    String(check.countryCode || ''),
    check.valid ? 1 : 0,
    check.reverseChargeEligible ? 1 : 0,
    String(check.companyName || ''),
    String(check.companyAddress || ''),
    String(check.consultationNumber || ''),
    String(check.customerEmail || ''),
    String(check.orderId || ''),
    String(check.source || 'vies_live')
  );

  return db.prepare('SELECT * FROM vat_checks WHERE id = ?').get(info.lastInsertRowid);
}

export function listVatChecks(db, shopDomain, limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 1000);
  return db
    .prepare(`
      SELECT *
      FROM vat_checks
      WHERE shop = ?
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(String(shopDomain || '').trim().toLowerCase(), safeLimit);
}

/**
 * Escapes CSV cells and neutralizes spreadsheet formula injection (=, +, -, @).
 */
function csvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports all VAT audit records for a shop in accountant-friendly CSV format (UTF-8 BOM for Excel/Steuerberater).
 */
export function exportVatChecksCsv(db, shopDomain) {
  const rows = listVatChecks(db, shopDomain, 1000);
  const headers = [
    'ID',
    'Date (UTC)',
    'VAT ID',
    'Country',
    'VIES Valid',
    'Reverse Charge (0% VAT)',
    'VIES Consultation Number',
    'Company Name',
    'Company Address',
    'Customer Email',
    'Order ID',
    'Source',
  ];

  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.created_at,
        r.vat_id,
        r.country_code,
        r.is_valid ? 'YES' : 'NO',
        r.reverse_charge_eligible ? 'YES' : 'NO',
        r.consultation_number,
        r.company_name,
        r.company_address,
        r.customer_email,
        r.order_id,
        r.source,
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function redactCustomerData(db, shopDomain, customerEmail) {
  if (!customerEmail) return 0;
  const info = db
    .prepare(`
      UPDATE vat_checks
      SET customer_email = '[redacted]'
      WHERE shop = ? AND lower(customer_email) = lower(?)
    `)
    .run(String(shopDomain || '').trim().toLowerCase(), String(customerEmail).trim());
  return info.changes;
}

export function redactShopData(db, shopDomain) {
  const shop = String(shopDomain || '').trim().toLowerCase();
  db.prepare('DELETE FROM vat_checks WHERE shop = ?').run(shop);
  db.prepare('DELETE FROM shops WHERE shop = ?').run(shop);
}
