# VatGuard — Shopify App Store Listing (Copy-Paste Ready)

## Basic Details
- **App Name:** `VatGuard: EU VAT & VIES Exempt`
- **Tagline (Subtitle):** `Instant EU VIES VAT ID validation, B2B Reverse Charge & tax audit CSV export.`
- **Category:** Store design → Cart & Checkout / Finances → Taxes
- **Languages:** English (storefront widget labels customizable to German, French, Dutch, etc.)
- **Privacy Policy URL:** `https://<YOUR_DOMAIN>/privacy`

## Search Keywords (ASO)
- `eu vat`
- `vies`
- `vat id validation`
- `b2b tax exempt`
- `reverse charge`
- `ust-idnr`
- `steuerberater csv`

## App Description

**Automate EU B2B VAT validation and Reverse Charge compliance without slowing down your store.**

Selling B2B across the European Union? Under EU Reverse Charge rules, you must validate your business customer's VAT ID (USt-IdNr.) against the official European Commission VIES database, apply 0% VAT for valid cross-border orders, and keep proof of every check for tax audits.

**VatGuard** handles the entire workflow in one lightweight, modern Theme App Extension:

- **Live EU VIES Validation:** Validates VAT IDs across all 27 EU member states directly against the official European Commission VIES REST API.
- **Automatic Cross-Border Reverse Charge:** Distinguishes domestic vs. cross-border EU B2B orders based on your store's home country, tagging verified customers and setting `tax_exempt` automatically.
- **Audit-Ready Proof on Every Order:** Saves the validated VAT ID, VIES status, and official VIES Consultation Number directly in cart attributes and your dashboard audit log.
- **1-Click CSV Export & Reverse Charge PDF Certificates:** Download a clean UTF-8 CSV audit report OR an official A4 **Reverse Charge & VIES Proof PDF** (with statutory DE/EN legal clauses per § 6a UStG & EU Directive 2006/112/EC) for every validated B2B order.
- **Multilingual Zero-Code Cart Widget (DE / EN / FR / NL):** Installs cleanly as a Shopify Theme App Extension block with automatic store locale detection — no theme file modifications, zero bloat.

## Key Benefits (Bullet Points)
1. **Official EU VIES API:** Real-time validation across all 27 EU countries (including Greece `EL`/`GR` normalization).
2. **Audit-Proof CSV Export:** Export complete VIES validation logs with Consultation Numbers in 1 click for your accountant or Steuerberater.
3. **Lightweight & Transparent Pricing:** Free forever for up to 10 checks/month; flat $14.99/mo Pro plan with 7-day free trial for unlimited checks.

## Pricing Plans
- **Free:** `$0/month` — Up to 10 live EU VIES validations per month, storefront cart VAT widget, VIES audit log.
- **Pro:** `$14.99/month` (7-day free trial) — Unlimited live EU VIES validations, automatic B2B customer tax-exemption & tagging, VIES Consultation Number archiving, 1-click CSV export for accountants.

## Reviewer Testing Instructions (for Shopify App Review Team)
1. Install **VatGuard: EU VAT & VIES Exempt** on your test store.
2. In the VatGuard dashboard, set your **Store Home Country** (e.g., `DE`) and click **Save Settings**.
3. Under **Live EU VIES Validator**, enter a valid cross-border EU VAT ID (e.g., `NL820646660B01` for ABN AMRO Bank N.V.) and click **Verify VAT ID**.
4. Confirm the live VIES response returns `Valid`, `Reverse Charge (0% VAT)`, company name/address, and adds a row to **Recent VIES Audit Log**.
5. Click **Export CSV** to download the audit log CSV file.
6. To test billing, click **Upgrade to Pro ($14.99/mo)** to initiate the Shopify Billing API subscription approval screen (7-day free trial).
7. To test the storefront widget, open **Online Store → Themes → Customize**, add the **VatGuard EU VAT Input** app block to the Cart section, enter `NL820646660B01`, and verify cart attributes are updated.
