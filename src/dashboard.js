import { EU_COUNTRIES } from './vies.js';
import { FREE_MONTHLY_LIMIT, PRO_PRICE_USD } from './db.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderDashboardHtml({ shop, usage, checks, viesMode, billingStatus = '' }) {
  const isPro = shop.plan === 'pro';
  const used = usage.used;
  const pct = isPro ? 100 : Math.min(100, Math.round((used / FREE_MONTHLY_LIMIT) * 100));
  const billingBannerHtml =
    billingStatus === 'active'
      ? `<div class="banner banner-ok">Pro subscription is active — unlimited EU VIES checks and CSV audit exports unlocked.</div>`
      : billingStatus === 'declined'
      ? `<div class="banner banner-warn">Subscription was not approved. Your store remains on the Free plan (${FREE_MONTHLY_LIMIT} checks/month).</div>`
      : '';

  const countryOptions = EU_COUNTRIES.map(
    (c) =>
      `<option value="${escapeHtml(c.code)}"${c.code === shop.store_country ? ' selected' : ''}>${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`
  ).join('');

  const rowsHtml = checks.length
    ? checks
        .map(
          (c) => `
      <tr>
        <td><code>${escapeHtml(c.vat_id)}</code></td>
        <td><span class="badge ${c.is_valid ? 'badge-ok' : 'badge-err'}">${c.is_valid ? 'Valid' : 'Invalid'}</span></td>
        <td><span class="badge ${c.reverse_charge_eligible ? 'badge-rc' : 'badge-muted'}">${c.reverse_charge_eligible ? '0% Reverse Charge' : 'Standard VAT'}</span></td>
        <td>${escapeHtml(c.company_name || '—')}</td>
        <td><code>${escapeHtml(c.consultation_number || '—')}</code></td>
        <td class="muted">${escapeHtml(c.created_at)}</td>
        <td style="white-space:nowrap;">
          <a class="btn btn-secondary" style="padding:4px 8px;font-size:12px;" href="/api/checks/${encodeURIComponent(c.id)}/certificate.pdf?shop=${encodeURIComponent(shop.shop)}">PDF</a>
          <a class="btn btn-secondary" style="padding:4px 8px;font-size:12px;" href="/api/checks/${encodeURIComponent(c.id)}/invoice?shop=${encodeURIComponent(shop.shop)}" target="_blank" rel="noopener">View</a>
        </td>
      </tr>`
        )
        .join('')
    : `<tr><td colspan="7" class="empty">No VAT validations yet. Test any EU VAT ID above to see live VIES logging in action.</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VatGuard — EU VAT & VIES Dashboard</title>
  <style>
    :root {
      --bg: #f6f6f7;
      --surface: #ffffff;
      --border: #e1e3e5;
      --text: #202223;
      --muted: #6d7175;
      --primary: #008060;
      --primary-hover: #006e52;
      --ok-bg: #e3f1df;
      --ok-text: #108043;
      --err-bg: #fbeae5;
      --err-text: #bf0711;
      --rc-bg: #e0f0ff;
      --rc-text: #005bd3;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .wrap { max-width: 1040px; margin: 0 auto; padding: 24px 16px 56px; }
    header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 12px; margin-bottom: 20px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .logo {
      width: 36px; height: 36px; border-radius: 10px; background: var(--primary);
      color: #fff; font-weight: 700; display: grid; place-items: center; font-size: 16px;
    }
    h1 { margin: 0; font-size: 20px; }
    .sub { color: var(--muted); font-size: 13px; margin: 2px 0 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; margin-bottom: 16px; }
    .card {
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 12px; padding: 18px 20px;
      box-shadow: 0 1px 2px rgba(0,0,0,0.03);
    }
    .card h2 { margin: 0 0 12px; font-size: 15px; display: flex; justify-content: space-between; align-items: center; }
    .plan-pill {
      font-size: 12px; padding: 3px 9px; border-radius: 999px; font-weight: 600;
      background: ${isPro ? 'var(--ok-bg)' : '#eef0f2'};
      color: ${isPro ? 'var(--ok-text)' : 'var(--text)'};
    }
    .bar { height: 8px; background: #ebebeb; border-radius: 999px; overflow: hidden; margin: 10px 0 6px; }
    .bar > div { height: 100%; background: var(--primary); width: ${pct}%; transition: width .3s; }
    label { display: block; font-size: 13px; font-weight: 500; margin: 10px 0 4px; }
    input[type="text"], select {
      width: 100%; padding: 9px 11px; border: 1px solid #c9cccf; border-radius: 8px;
      font-size: 14px; background: #fff; color: var(--text);
    }
    .row { display: flex; gap: 8px; align-items: center; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 9px 14px; border-radius: 8px; border: 1px solid transparent;
      font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none;
    }
    .btn-primary { background: var(--primary); color: #fff; }
    .btn-primary:hover { background: var(--primary-hover); }
    .btn-secondary { background: #fff; color: var(--text); border-color: #c9cccf; }
    .btn-secondary:hover { background: #f6f6f7; }
    .result-box {
      margin-top: 12px; padding: 10px 12px; border-radius: 8px; font-size: 13px; display: none;
    }
    .result-ok { background: var(--ok-bg); color: #0a522b; display: block; }
    .result-err { background: var(--err-bg); color: #8c060c; display: block; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; font-size: 12px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .badge-ok { background: var(--ok-bg); color: var(--ok-text); }
    .badge-err { background: var(--err-bg); color: var(--err-text); }
    .badge-rc { background: var(--rc-bg); color: var(--rc-text); }
    .badge-muted { background: #eef0f2; color: var(--muted); }
    .muted { color: var(--muted); font-size: 12px; }
    .empty { text-align: center; color: var(--muted); padding: 24px 8px; }
    .table-wrap { overflow-x: auto; }
    .banner { padding: 12px 16px; border-radius: 10px; font-size: 13px; font-weight: 500; margin-bottom: 16px; }
    .banner-ok { background: var(--ok-bg); color: #0a522b; border: 1px solid #b7e4c7; }
    .banner-warn { background: #fff8e6; color: #7a4f01; border: 1px solid #fde68a; }
    .log-tools { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .search-input { max-width: 240px; padding: 6px 10px !important; font-size: 13px !important; }
    footer { margin-top: 24px; text-align: center; font-size: 12px; color: var(--muted); }
    footer a { color: var(--muted); }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="brand">
        <div class="logo">VG</div>
        <div>
          <h1>VatGuard — EU VAT &amp; VIES</h1>
          <p class="sub">Store: <strong>${escapeHtml(shop.shop)}</strong> &middot; Mode: <code>${escapeHtml(viesMode)}</code></p>
        </div>
      </div>
      <div class="row">
        <a class="btn btn-secondary" href="/widget-preview?shop=${encodeURIComponent(shop.shop)}" target="_blank" rel="noopener">Preview Cart Widget</a>
        <a class="btn btn-secondary" href="/api/checks.csv?shop=${encodeURIComponent(shop.shop)}">Export CSV (Steuerberater)</a>
        ${
          isPro
            ? `<span class="plan-pill">Pro Active ($${PRO_PRICE_USD}/mo)</span>`
            : `<button class="btn btn-primary" id="upgradeBtn">Upgrade to Pro ($${PRO_PRICE_USD}/mo)</button>`
        }
      </div>
    </header>
    ${billingBannerHtml}

    <div class="grid">
      <section class="card">
        <h2>
          Live EU VIES Validator
          <span class="plan-pill" id="usagePill">${isPro ? 'Unlimited' : `${used} / ${FREE_MONTHLY_LIMIT} Free this month`}</span>
        </h2>
        <div class="bar"><div id="usageBar"></div></div>
        <p class="muted" style="margin:0 0 12px;">
          Test any EU VAT ID against the official European Commission VIES database. Cross-border valid IDs qualify for 0% Reverse Charge.
        </p>
        <form id="validateForm">
          <label for="vatInput">EU VAT ID (USt-IdNr.)</label>
          <div class="row">
            <input id="vatInput" type="text" placeholder="e.g. NL009999999B01 or ATU12345678" required />
            <button class="btn btn-primary" type="submit">Validate</button>
          </div>
        </form>
        <div id="validateResult" class="result-box"></div>
      </section>

      <section class="card">
        <h2>Store Tax &amp; Widget Settings</h2>
        <form id="settingsForm">
          <label for="storeCountry">Store Home Country (for Reverse Charge)</label>
          <select id="storeCountry">${countryOptions}</select>

          <label for="requesterVat">Your Store VAT ID (optional, returns VIES Consultation Number)</label>
          <input id="requesterVat" type="text" value="${escapeHtml(shop.requester_vat_id)}" placeholder="e.g. DE123456789" />

          <label for="sellerName">Seller Company Name (shown on Reverse Charge PDF)</label>
          <input id="sellerName" type="text" value="${escapeHtml(shop.seller_name || '')}" placeholder="e.g. Muster GmbH" />

          <label for="sellerAddress">Seller Business Address (shown on Reverse Charge PDF)</label>
          <input id="sellerAddress" type="text" value="${escapeHtml(shop.seller_address || '')}" placeholder="e.g. Musterstraße 1, 10115 Berlin, Germany" />

          <label for="widgetHeading">Cart Widget Heading</label>
          <input id="widgetHeading" type="text" value="${escapeHtml(shop.widget_heading)}" />

          <label style="display:flex;align-items:center;gap:8px;margin-top:12px;">
            <input id="autoExempt" type="checkbox" ${shop.auto_tax_exempt ? 'checked' : ''} />
            Auto-apply B2B Tax Exemption (Reverse Charge)
          </label>

          <div style="margin-top:14px;display:flex;align-items:center;gap:10px;">
            <button class="btn btn-primary" type="submit">Save Settings</button>
            <span id="settingsMsg" class="muted"></span>
          </div>
        </form>
      </section>
    </div>

    <section class="card">
      <h2>
        <span>Recent VIES Audit Log</span>
        <div class="log-tools">
          <input id="logSearch" class="search-input" type="text" placeholder="Filter VAT ID or company..." aria-label="Filter audit log" />
        </div>
      </h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>VAT ID</th>
              <th>VIES Status</th>
              <th>Tax Rule</th>
              <th>Company</th>
              <th>Consultation #</th>
              <th>Date (UTC)</th>
              <th>Proof PDF</th>
            </tr>
          </thead>
          <tbody id="checksBody">${rowsHtml}</tbody>
        </table>
      </div>
    </section>

    <footer>
      VatGuard Shopify App &middot; <a href="/privacy">Privacy Policy (GDPR / DSGVO)</a> &middot; <a href="/health">System Health</a>
    </footer>
  </div>

  <script>
    const SHOP = ${JSON.stringify(shop.shop)};
    const FREE_LIMIT = ${FREE_MONTHLY_LIMIT};

    function createBadge(text, cls) {
      const span = document.createElement('span');
      span.className = 'badge ' + cls;
      span.textContent = text;
      return span;
    }

    function prependAuditRow(data) {
      const tbody = document.getElementById('checksBody');
      const emptyRow = tbody.querySelector('.empty');
      if (emptyRow) tbody.innerHTML = '';

      const tr = document.createElement('tr');
      const tdVat = document.createElement('td');
      const codeVat = document.createElement('code');
      codeVat.textContent = data.vatId || '';
      tdVat.appendChild(codeVat);

      const tdStatus = document.createElement('td');
      tdStatus.appendChild(createBadge(data.valid ? 'Valid' : 'Invalid', data.valid ? 'badge-ok' : 'badge-err'));

      const tdRule = document.createElement('td');
      tdRule.appendChild(
        createBadge(
          data.reverseChargeEligible ? '0% Reverse Charge' : 'Standard VAT',
          data.reverseChargeEligible ? 'badge-rc' : 'badge-muted'
        )
      );

      const tdCompany = document.createElement('td');
      tdCompany.textContent = data.companyName || '—';

      const tdConsult = document.createElement('td');
      const codeConsult = document.createElement('code');
      codeConsult.textContent = data.consultationNumber || '—';
      tdConsult.appendChild(codeConsult);

      const tdDate = document.createElement('td');
      tdDate.className = 'muted';
      tdDate.textContent = new Date().toISOString().replace('T', ' ').slice(0, 19);

      const tdActions = document.createElement('td');
      tdActions.style.whiteSpace = 'nowrap';
      if (data.checkId) {
        const pdfLink = document.createElement('a');
        pdfLink.className = 'btn btn-secondary';
        pdfLink.style.cssText = 'padding:4px 8px;font-size:12px;margin-right:4px;';
        pdfLink.href = '/api/checks/' + encodeURIComponent(data.checkId) + '/certificate.pdf?shop=' + encodeURIComponent(SHOP);
        pdfLink.textContent = 'PDF';

        const viewLink = document.createElement('a');
        viewLink.className = 'btn btn-secondary';
        viewLink.style.cssText = 'padding:4px 8px;font-size:12px;';
        viewLink.href = '/api/checks/' + encodeURIComponent(data.checkId) + '/invoice?shop=' + encodeURIComponent(SHOP);
        viewLink.target = '_blank';
        viewLink.rel = 'noopener';
        viewLink.textContent = 'View';

        tdActions.append(pdfLink, viewLink);
      }

      tr.append(tdVat, tdStatus, tdRule, tdCompany, tdConsult, tdDate, tdActions);
      tbody.prepend(tr);
    }

    document.getElementById('logSearch').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll('#checksBody tr').forEach((tr) => {
        if (tr.querySelector('.empty')) return;
        tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    });

    document.getElementById('validateForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const vatId = document.getElementById('vatInput').value.trim();
      const box = document.getElementById('validateResult');
      box.className = 'result-box';
      box.style.display = 'block';
      box.textContent = 'Checking EU VIES...';

      const res = await fetch('/api/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shop: SHOP, vatId })
      });
      const data = await res.json();
      if (!res.ok) {
        box.className = 'result-box result-err';
        box.textContent = data.error || 'Validation failed.';
        return;
      }

      box.className = 'result-box ' + (data.valid ? 'result-ok' : 'result-err');
      box.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = data.valid ? 'VALID' : 'INVALID';
      box.appendChild(strong);
      box.appendChild(document.createTextNode(' — ' + (data.reason || '')));
      if (data.companyName) {
        box.appendChild(document.createElement('br'));
        box.appendChild(document.createTextNode('Company: ' + data.companyName));
      }
      if (data.consultationNumber) {
        box.appendChild(document.createElement('br'));
        box.appendChild(document.createTextNode('Consultation #: '));
        const code = document.createElement('code');
        code.textContent = data.consultationNumber;
        box.appendChild(code);
      }

      if (data.formatValid && !data.viesUnavailable) {
        prependAuditRow(data);
      }
      if (data.usage && data.usage.plan !== 'pro') {
        const pill = document.getElementById('usagePill');
        const bar = document.getElementById('usageBar');
        if (pill) pill.textContent = data.usage.used + ' / ' + FREE_LIMIT + ' Free this month';
        if (bar) bar.style.width = Math.min(100, Math.round((data.usage.used / FREE_LIMIT) * 100)) + '%';
      }
    });

    document.getElementById('settingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('settingsMsg');
      msg.textContent = 'Saving...';
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop: SHOP,
          store_country: document.getElementById('storeCountry').value,
          requester_vat_id: document.getElementById('requesterVat').value,
          seller_name: document.getElementById('sellerName').value,
          seller_address: document.getElementById('sellerAddress').value,
          widget_heading: document.getElementById('widgetHeading').value,
          auto_tax_exempt: document.getElementById('autoExempt').checked
        })
      });
      msg.textContent = res.ok ? 'Saved!' : 'Error saving settings';
    });

    const upgradeBtn = document.getElementById('upgradeBtn');
    if (upgradeBtn) {
      upgradeBtn.addEventListener('click', async () => {
        const res = await fetch('/api/billing/upgrade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shop: SHOP })
        });
        const data = await res.json();
        if (data.confirmationUrl) {
          window.top.location.href = data.confirmationUrl;
        } else if (data.upgraded) {
          window.location.reload();
        } else {
          alert(data.error || 'Unable to start billing upgrade.');
        }
      });
    }
  </script>
</body>
</html>`;
}

export function renderPrivacyHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VatGuard — Privacy Policy (GDPR / DSGVO)</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 760px; margin: 40px auto; padding: 0 20px; color: #202223; line-height: 1.6; }
    h1, h2 { color: #008060; }
  </style>
</head>
<body>
  <h1>VatGuard — Privacy Policy (GDPR / DSGVO)</h1>
  <p>Last updated: December 2026</p>
  <h2>1. Data We Process</h2>
  <p>VatGuard processes only the data required to validate European VAT IDs and document B2B Reverse Charge tax exemptions: shop domain, submitted EU VAT ID, VIES validation status, VIES consultation number, company name/address returned by VIES, and optional order/customer reference.</p>
  <h2>2. Third-Party Services</h2>
  <p>Submitted VAT IDs are transmitted to the official European Commission VIES REST API solely for real-time tax validity verification.</p>
  <h2>3. Data Retention &amp; GDPR Webhooks</h2>
  <p>VatGuard implements Shopify's mandatory GDPR webhooks (<code>customers/data_request</code>, <code>customers/redact</code>, and <code>shop/redact</code>). When a store uninstalls the app, all store data is deleted upon Shopify's redaction notice.</p>
  <h2>4. Contact</h2>
  <p>For data protection inquiries, contact the app operator via the support email listed on the Shopify App Store listing.</p>
</body>
</html>`;
}
