# VatGuard — EU VAT Validator & B2B Tax Exempt (Shopify App)

Zero-dependency Node.js 22 Shopify App that validates European VAT IDs in real time via the official **EU Commission VIES REST API**, enables B2B **Reverse Charge** tax exemption, and exports tax-audit **CSV reports** (with VIES Consultation Numbers) for accountants / Steuerberater.

## Features
- **Live EU VIES Validation**: Format validation for all 27 EU member states + Northern Ireland (`XI`) and live lookup against `ec.europa.eu`.
- **Cross-Border Reverse Charge Logic**: Automatically distinguishes domestic vs. intra-EU cross-border B2B orders.
- **Audit Log & CSV Export**: Stores every check with timestamp, company name/address, and official VIES Consultation Number.
- **Freemium Billing Ready**: Free tier (10 live checks/month) + Pro tier ($14.99/mo, 7-day trial) via Shopify GraphQL Billing API.
- **Theme App Extension**: Drop-in cart widget (`extensions/vat-cart-widget`) that writes verified VAT attributes straight to the Shopify cart.
- **Shopify App Store Compliance**: OAuth HMAC verification, App Proxy signature verification, mandatory GDPR webhooks, and `/privacy` page.

## Quick Start (Local, €0)
```bash
# Run automated tests
npm test

# Start local server in demo/live mode
VIES_MODE=mock npm start
# Open http://localhost:3000
```

## Deploy for €0/month (Render / Fly.io)
1. Push this directory to a private GitHub repository.
2. Create a free Web Service on **Render.com** or **Fly.io** (Node 22).
3. Set environment variables from `.env.example`.
4. Update `shopify.app.toml` with your `client_id` and production `application_url`.
