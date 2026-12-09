/**
 * Zero-dependency EU Reverse Charge VIES Proof PDF & Printable Invoice generator.
 * Produces a standards-compliant A4 PDF-1.4 document with Helvetica/Helvetica-Bold
 * typography for Finanzamt / Steuerberater tax audits.
 */

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Transliterates common European diacritics to WinAnsi-safe ASCII for built-in PDF Helvetica font
 * and escapes PDF literal string special characters.
 */
function pdfText(value) {
  const map = {
    ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss',
    Ä: 'Ae', Ö: 'Oe', Ü: 'Ue',
    é: 'e', è: 'e', ê: 'e', ë: 'e',
    á: 'a', à: 'a', â: 'a', å: 'a',
    ó: 'o', ò: 'o', ô: 'o', ø: 'o',
    ú: 'u', ù: 'u', û: 'u',
    í: 'i', ì: 'i', î: 'i', ï: 'i',
    ñ: 'n', ç: 'c', '€': 'EUR ', '—': '-', '–': '-', '§': 'Sec. ',
  };
  const clean = String(value ?? '')
    .replace(/[äöüßÄÖÜéèêëáàâåóòôøúùûíìîïñç€—–§]/g, (ch) => map[ch] || ch)
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLines(text, maxChars = 78) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : ['-'];
}

/**
 * Generates a real binary A4 PDF-1.4 Reverse Charge & EU VIES Audit Proof Certificate.
 * @returns {Buffer}
 */
export function buildReverseChargePdf({ shop, check }) {
  const ops = [];
  const addText = (x, y, size, font, text, rgb = '0.12 0.13 0.14') => {
    ops.push(`BT /${font} ${size} Tf ${rgb} rg ${x} ${y} Td (${pdfText(text)}) Tj ET`);
  };
  const addRect = (x, y, w, h, fillRgb) => {
    ops.push(`q ${fillRgb} rg ${x} ${y} ${w} ${h} re f Q`);
  };
  const addLine = (x1, y1, x2, y2, strokeRgb = '0.85 0.87 0.89', width = 0.75) => {
    ops.push(`q ${width} w ${strokeRgb} RG ${x1} ${y1} m ${x2} ${y2} l S Q`);
  };

  // A4 page size: 595 x 842 pt
  // Top dark emerald header bar
  addRect(0, 748, 595, 94, '0.04 0.23 0.18');
  addText(48, 804, 20, 'F2', 'VatGuard — EU VIES & Reverse Charge Proof', '1 1 1');
  addText(
    48,
    782,
    10.5,
    'F1',
    'Official B2B VAT ID Verification Certificate for Tax Audits (Finanzamt / Steuerberater)',
    '0.82 0.96 0.90'
  );
  addText(48, 762, 9.5, 'F1', `Certificate ID: VG-${check.id}  |  Issued (UTC): ${check.created_at}`, '0.98 0.80 0.08');

  // Status banner
  const isValid = Boolean(check.is_valid);
  const isRC = Boolean(check.reverse_charge_eligible);
  addRect(48, 692, 499, 40, isValid ? '0.89 0.96 0.92' : '0.99 0.91 0.90');
  addText(
    62,
    714,
    12,
    'F2',
    isValid
      ? isRC
        ? 'STATUS: VALID EU VAT ID — 0% VAT REVERSE CHARGE ELIGIBLE'
        : 'STATUS: VALID DOMESTIC EU VAT ID — LOCAL VAT APPLIES'
      : 'STATUS: INVALID / UNVERIFIED EU VAT ID',
    isValid ? '0.05 0.41 0.20' : '0.72 0.05 0.07'
  );
  addText(
    62,
    699,
    9.5,
    'F1',
    `Source: ${check.source || 'vies_live'}  |  VIES Consultation #: ${check.consultation_number || 'Not requested (set Store VAT ID in Settings)'}`,
    '0.25 0.28 0.30'
  );

  // Two columns: Seller & Buyer
  let y = 660;
  addText(48, y, 11, 'F2', 'SELLER (MERCHANT)', '0.04 0.35 0.27');
  addText(312, y, 11, 'F2', 'BUYER (EU B2B CUSTOMER)', '0.04 0.35 0.27');
  addLine(48, y - 6, 547, y - 6);

  y -= 24;
  addText(48, y, 10, 'F2', shop.seller_name || shop.shop);
  addText(312, y, 10, 'F2', check.company_name || 'Verified EU Business');

  y -= 15;
  addText(48, y, 9.5, 'F1', `Store: ${shop.shop}`, '0.35 0.38 0.42');
  addText(312, y, 9.5, 'F2', `EU VAT ID: ${check.vat_id}`, '0.04 0.35 0.27');

  y -= 15;
  addText(48, y, 9.5, 'F1', `Country: ${shop.store_country || 'DE'}  |  VAT ID: ${shop.requester_vat_id || '—'}`, '0.35 0.38 0.42');
  addText(312, y, 9.5, 'F1', `Country: ${check.country_code || '—'}`, '0.35 0.38 0.42');

  y -= 15;
  const sellerAddrLines = wrapLines(shop.seller_address || 'Address not configured in VatGuard Settings', 40);
  const buyerAddrLines = wrapLines(check.company_address || 'Address not returned by member state VIES', 40);
  const maxAddrLines = Math.max(sellerAddrLines.length, buyerAddrLines.length);
  for (let i = 0; i < maxAddrLines; i += 1) {
    if (sellerAddrLines[i]) addText(48, y, 9, 'F1', sellerAddrLines[i], '0.35 0.38 0.42');
    if (buyerAddrLines[i]) addText(312, y, 9, 'F1', buyerAddrLines[i], '0.35 0.38 0.42');
    y -= 13;
  }

  // Verification Details Table
  y -= 18;
  addText(48, y, 11, 'F2', 'VIES VERIFICATION AUDIT RECORD', '0.04 0.35 0.27');
  addLine(48, y - 6, 547, y - 6);
  y -= 24;

  const rows = [
    ['Validated EU VAT ID', check.vat_id || '—'],
    ['Member State', check.country_code || '—'],
    ['VIES Registry Status', isValid ? 'VALID (Active in EU VIES)' : 'INVALID'],
    ['Tax Exemption Rule', isRC ? '0% VAT — Intra-EU Reverse Charge' : 'Standard Local VAT'],
    ['VIES Consultation Number', check.consultation_number || '—'],
    ['Verification Timestamp (UTC)', check.created_at || '—'],
    ['Customer Email / Order Ref', [check.customer_email, check.order_id].filter(Boolean).join(' / ') || '—'],
  ];

  for (let i = 0; i < rows.length; i += 1) {
    if (i % 2 === 0) addRect(48, y - 6, 499, 20, '0.96 0.97 0.98');
    addText(56, y, 9.5, 'F2', rows[i][0], '0.28 0.31 0.35');
    addText(235, y, 9.5, 'F1', rows[i][1], '0.10 0.12 0.14');
    y -= 22;
  }

  // Statutory Legal Clause Box
  y -= 16;
  addRect(48, y - 92, 499, 104, '0.97 0.98 0.99');
  addLine(48, y + 12, 547, y + 12, '0.04 0.35 0.27', 1.5);
  addText(60, y - 4, 10, 'F2', 'STATUTORY REVERSE CHARGE NOTICE (EU & DACH COMPLIANCE)', '0.04 0.35 0.27');

  const legalDe =
    'DE: Steuerfreie innergemeinschaftliche Lieferung gem. Sec. 4 Nr. 1b i.V.m. Sec. 6a UStG. Steuerschuldnerschaft des Leistungsempfaengers (Reverse Charge).';
  const legalEn =
    'EN: VAT-exempt intra-Community B2B supply (0% VAT). Reverse Charge applies pursuant to Art. 138 and Art. 196 of EU Council Directive 2006/112/EC.';

  let ly = y - 22;
  for (const line of wrapLines(legalDe, 86)) {
    addText(60, ly, 8.8, 'F1', line, '0.22 0.25 0.28');
    ly -= 13;
  }
  ly -= 4;
  for (const line of wrapLines(legalEn, 86)) {
    addText(60, ly, 8.8, 'F1', line, '0.22 0.25 0.28');
    ly -= 13;
  }

  // Footer
  addLine(48, 62, 547, 62);
  addText(
    48,
    46,
    8.5,
    'F1',
    'Generated by VatGuard Shopify App (https://vatguard-shopify.onrender.com) — Keep with B2B invoice for tax audit.',
    '0.45 0.48 0.52'
  );

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
    `6 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

/**
 * Renders a clean printable HTML B2B Reverse Charge Invoice + VIES Proof view.
 */
export function renderReverseChargeInvoiceHtml({ shop, check }) {
  const isRC = Boolean(check.reverse_charge_eligible);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Reverse Charge Proof &amp; Invoice — ${escapeHtml(check.vat_id)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; background: #f3f4f6; color: #111827; padding: 24px 16px; }
    .toolbar { max-width: 820px; margin: 0 auto 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .btn { padding: 9px 14px; border-radius: 8px; border: 1px solid #d1d5db; background: #fff; color: #111827; font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #008060; color: #fff; border-color: #008060; }
    .sheet { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 36px; box-shadow: 0 4px 18px rgba(0,0,0,0.05); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #008060; padding-bottom: 18px; margin-bottom: 22px; gap: 16px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 22px; color: #0b3b2e; }
    .meta { font-size: 13px; color: #4b5563; text-align: right; }
    .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 24px; font-size: 14px; }
    .cols h3 { margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #008060; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #e3f5ec; color: #0d6832; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 14px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e5e7eb; }
    th { background: #f9fafb; font-size: 12px; color: #4b5563; }
    .legal { background: #f8fafc; border-left: 4px solid #008060; padding: 14px 16px; font-size: 13px; line-height: 1.55; color: #374151; }
    @media print { body { background: #fff; padding: 0; } .toolbar { display: none; } .sheet { border: none; box-shadow: none; padding: 0; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <a class="btn" href="/?shop=${encodeURIComponent(shop.shop)}">&larr; Back to Dashboard</a>
    <div style="display:flex;gap:8px;">
      <a class="btn btn-primary" href="/api/checks/${encodeURIComponent(check.id)}/certificate.pdf?shop=${encodeURIComponent(shop.shop)}">Download Official PDF</a>
      <button class="btn" onclick="window.print()">Print Page</button>
    </div>
  </div>

  <div class="sheet">
    <div class="top">
      <div>
        <h1>EU VIES &amp; Reverse Charge Certificate</h1>
        <div style="font-size:13px;color:#4b5563;margin-top:4px;">Tax Audit Proof for Finanzamt / Steuerberater</div>
      </div>
      <div class="meta">
        <strong>Certificate #:</strong> VG-${escapeHtml(check.id)}<br />
        <strong>Verified (UTC):</strong> ${escapeHtml(check.created_at)}<br />
        <strong>VIES Consultation #:</strong> <code>${escapeHtml(check.consultation_number || '—')}</code>
      </div>
    </div>

    <span class="badge">${isRC ? '✓ VALID EU VAT ID — 0% REVERSE CHARGE ELIGIBLE' : '✓ VALID EU VAT ID — DOMESTIC VAT'}</span>

    <div class="cols">
      <div>
        <h3>Seller (Merchant)</h3>
        <strong>${escapeHtml(shop.seller_name || shop.shop)}</strong><br />
        ${shop.seller_address ? `${escapeHtml(shop.seller_address)}<br />` : ''}
        Store: ${escapeHtml(shop.shop)}<br />
        Country: ${escapeHtml(shop.store_country)}<br />
        Seller VAT ID: <code>${escapeHtml(shop.requester_vat_id || '—')}</code>
      </div>
      <div>
        <h3>Buyer (EU B2B Customer)</h3>
        <strong>${escapeHtml(check.company_name || 'Verified EU Business')}</strong><br />
        ${check.company_address ? `${escapeHtml(check.company_address)}<br />` : ''}
        Buyer VAT ID: <code>${escapeHtml(check.vat_id)}</code><br />
        Country: ${escapeHtml(check.country_code)}
      </div>
    </div>

    <table>
      <thead>
        <tr><th>Audit Field</th><th>Verified Value</th></tr>
      </thead>
      <tbody>
        <tr><td>VIES Status</td><td><strong>${check.is_valid ? 'VALID (Active in EU VIES)' : 'INVALID'}</strong></td></tr>
        <tr><td>VAT Rate Rule</td><td>${isRC ? '0% VAT — Intra-EU Reverse Charge' : 'Standard Domestic VAT'}</td></tr>
        <tr><td>VIES Source</td><td><code>${escapeHtml(check.source)}</code></td></tr>
        <tr><td>Order / Customer Ref</td><td>${escapeHtml([check.order_id, check.customer_email].filter(Boolean).join(' · ') || '—')}</td></tr>
      </tbody>
    </table>

    <div class="legal">
      <strong>DE:</strong> Steuerfreie innergemeinschaftliche Lieferung gem. § 4 Nr. 1b i.V.m. § 6a UStG. Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge).<br />
      <strong>EN:</strong> VAT-exempt intra-Community B2B supply (0% VAT). Reverse Charge pursuant to Art. 138 / Art. 196 of EU Council Directive 2006/112/EC.
    </div>
  </div>
</body>
</html>`;
}
