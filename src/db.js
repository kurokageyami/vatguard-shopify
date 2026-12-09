import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const FREE_MONTHLY_LIMIT = 10;
export const PRO_PRICE_USD = 14.99;

function encodeTursoArg(value) {
  if (value === null || value === undefined) {
    return { type: 'null' };
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return { type: 'integer', value: String(value) };
    }
    return { type: 'float', value };
  }
  return { type: 'text', value: String(value) };
}

function decodeTursoCell(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer' || cell.type === 'float') return Number(cell.value);
  return String(cell.value ?? '');
}

/**
 * Lightweight zero-dependency Turso (libSQL) adapter using Hrana v2 HTTP pipeline API.
 */
export function createTursoAdapter({ url, authToken, fetchImpl = fetch }) {
  const endpoint = `${String(url).trim().replace(/^libsql:\/\//i, 'https://').replace(/\/$/, '')}/v2/pipeline`;

  async function execute(sql, params = []) {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            type: 'execute',
            stmt: {
              sql,
              args: params.map(encodeTursoArg),
            },
          },
          { type: 'close' },
        ],
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Turso HTTP error (${res.status}): ${text.slice(0, 300)}`);
    }

    const data = await res.json();
    const first = data?.results?.[0];
    if (!first || first.type === 'error') {
      throw new Error(`Turso SQL error: ${first?.error?.message || 'Unknown error'}`);
    }
    return first.response?.result || {};
  }

  function mapRows(result) {
    const cols = result.cols || [];
    const rows = result.rows || [];
    return rows.map((row) => {
      const obj = {};
      for (let i = 0; i < cols.length; i += 1) {
        obj[cols[i].name] = decodeTursoCell(row[i]);
      }
      return obj;
    });
  }

  return {
    backend: 'turso',
    async get(sql, params = []) {
      const result = await execute(sql, params);
      return mapRows(result)[0];
    },
    async all(sql, params = []) {
      const result = await execute(sql, params);
      return mapRows(result);
    },
    async run(sql, params = []) {
      const result = await execute(sql, params);
      return {
        changes: Number(result.affected_row_count || 0),
        lastInsertRowid: Number(result.last_insert_rowid || 0),
      };
    },
    async exec(sql) {
      const statements = sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const stmt of statements) {
        await execute(stmt);
      }
    },
    close() {},
  };
}

function createSqliteAdapter(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode = WAL;');

  return {
    backend: 'sqlite',
    async get(sql, params = []) {
      return raw.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return raw.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      const info = raw.prepare(sql).run(...params);
      return {
        changes: Number(info.changes || 0),
        lastInsertRowid: Number(info.lastInsertRowid || 0),
      };
    },
    async exec(sql) {
      raw.exec(sql);
    },
    close() {
      raw.close();
    },
  };
}

export async function initDatabase(options = {}) {
  const opts = typeof options === 'string' ? { dbPath: options } : options || {};
  const tursoUrl = opts.tursoUrl ?? process.env.TURSO_DATABASE_URL ?? '';
  const tursoAuthToken = opts.tursoAuthToken ?? process.env.TURSO_AUTH_TOKEN ?? '';

  const db =
    tursoUrl && tursoAuthToken && opts.dbPath !== ':memory:'
      ? createTursoAdapter({ url: tursoUrl, authToken: tursoAuthToken })
      : createSqliteAdapter(opts.dbPath || process.env.DB_PATH || './data/vatguard.sqlite');

  await db.exec(`
    CREATE TABLE IF NOT EXISTS shops (
      shop TEXT PRIMARY KEY,
      access_token TEXT NOT NULL DEFAULT '',
      refresh_token TEXT NOT NULL DEFAULT '',
      token_expires_at INTEGER NOT NULL DEFAULT 0,
      store_country TEXT NOT NULL DEFAULT 'DE',
      requester_vat_id TEXT NOT NULL DEFAULT '',
      seller_name TEXT NOT NULL DEFAULT '',
      seller_address TEXT NOT NULL DEFAULT '',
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

  // Safe schema migration for existing SQLite/Turso databases
  const cols = (await db.all('PRAGMA table_info(shops)')).map((c) => c.name);
  if (!cols.includes('refresh_token')) {
    await db.exec("ALTER TABLE shops ADD COLUMN refresh_token TEXT NOT NULL DEFAULT '';");
  }
  if (!cols.includes('token_expires_at')) {
    await db.exec('ALTER TABLE shops ADD COLUMN token_expires_at INTEGER NOT NULL DEFAULT 0;');
  }
  if (!cols.includes('seller_name')) {
    await db.exec("ALTER TABLE shops ADD COLUMN seller_name TEXT NOT NULL DEFAULT '';");
  }
  if (!cols.includes('seller_address')) {
    await db.exec("ALTER TABLE shops ADD COLUMN seller_address TEXT NOT NULL DEFAULT '';");
  }

  return db;
}

export async function getOrCreateShop(db, shopDomain) {
  const normalized = String(shopDomain || '').trim().toLowerCase();
  let row = await db.get('SELECT * FROM shops WHERE shop = ?', [normalized]);
  if (!row) {
    await db.run('INSERT OR IGNORE INTO shops (shop) VALUES (?)', [normalized]);
    row = await db.get('SELECT * FROM shops WHERE shop = ?', [normalized]);
  }
  return row;
}

export async function updateShopSettings(db, shopDomain, updates) {
  const shop = await getOrCreateShop(db, shopDomain);
  const next = {
    access_token: updates.access_token ?? shop.access_token,
    refresh_token: updates.refresh_token ?? shop.refresh_token ?? '',
    token_expires_at:
      typeof updates.token_expires_at === 'number'
        ? updates.token_expires_at
        : Number(shop.token_expires_at || 0),
    store_country: (updates.store_country ?? shop.store_country).toUpperCase().slice(0, 2),
    requester_vat_id: String(updates.requester_vat_id ?? shop.requester_vat_id).trim().toUpperCase(),
    seller_name: String(updates.seller_name ?? shop.seller_name ?? '').trim().slice(0, 120),
    seller_address: String(updates.seller_address ?? shop.seller_address ?? '').trim().slice(0, 200),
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

  await db.run(
    `
    UPDATE shops
    SET access_token = ?,
        refresh_token = ?,
        token_expires_at = ?,
        store_country = ?,
        requester_vat_id = ?,
        seller_name = ?,
        seller_address = ?,
        plan = ?,
        auto_tax_exempt = ?,
        widget_heading = ?,
        widget_placeholder = ?,
        updated_at = datetime('now')
    WHERE shop = ?
  `,
    [
      next.access_token,
      next.refresh_token,
      next.token_expires_at,
      next.store_country,
      next.requester_vat_id,
      next.seller_name,
      next.seller_address,
      next.plan,
      next.auto_tax_exempt,
      next.widget_heading,
      next.widget_placeholder,
      shop.shop,
    ]
  );

  return getOrCreateShop(db, shop.shop);
}

export async function getMonthlyUsage(db, shopDomain) {
  const row = await db.get(
    `
      SELECT COUNT(*) AS count
      FROM vat_checks
      WHERE shop = ?
        AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')
    `,
    [String(shopDomain || '').trim().toLowerCase()]
  );
  return Number(row?.count || 0);
}

export async function canPerformCheck(db, shopDomain) {
  const shop = await getOrCreateShop(db, shopDomain);
  const used = await getMonthlyUsage(db, shop.shop);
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

export async function recordVatCheck(db, shopDomain, check) {
  const shop = String(shopDomain || '').trim().toLowerCase();
  const info = await db.run(
    `
    INSERT INTO vat_checks (
      shop, vat_id, country_code, is_valid, reverse_charge_eligible,
      company_name, company_address, consultation_number,
      customer_email, order_id, source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    [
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
      String(check.source || 'vies_live'),
    ]
  );

  return db.get('SELECT * FROM vat_checks WHERE id = ?', [info.lastInsertRowid]);
}

export async function listVatChecks(db, shopDomain, limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 1000);
  return db.all(
    `
      SELECT *
      FROM vat_checks
      WHERE shop = ?
      ORDER BY id DESC
      LIMIT ?
    `,
    [String(shopDomain || '').trim().toLowerCase(), safeLimit]
  );
}

export async function getVatCheckById(db, shopDomain, id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  return (
    (await db.get('SELECT * FROM vat_checks WHERE id = ? AND shop = ?', [
      numId,
      String(shopDomain || '').trim().toLowerCase(),
    ])) || null
  );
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
export async function exportVatChecksCsv(db, shopDomain) {
  const rows = await listVatChecks(db, shopDomain, 1000);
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

export async function redactCustomerData(db, shopDomain, customerEmail) {
  if (!customerEmail) return 0;
  const info = await db.run(
    `
      UPDATE vat_checks
      SET customer_email = '[redacted]'
      WHERE shop = ? AND lower(customer_email) = lower(?)
    `,
    [String(shopDomain || '').trim().toLowerCase(), String(customerEmail).trim()]
  );
  return info.changes;
}

export async function redactShopData(db, shopDomain) {
  const shop = String(shopDomain || '').trim().toLowerCase();
  await db.run('DELETE FROM vat_checks WHERE shop = ?', [shop]);
  await db.run('DELETE FROM shops WHERE shop = ?', [shop]);
}
