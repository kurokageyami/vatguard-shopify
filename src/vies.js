/**
 * EU VAT ID format validation (all 27 EU member states + Northern Ireland XI)
 * and live lookup against the official European Commission VIES REST API.
 */

export const EU_VAT_PATTERNS = {
  AT: /^U\d{8}$/,
  BE: /^[01]\d{9}$/,
  BG: /^\d{9,10}$/,
  CY: /^\d{8}[A-Z]$/,
  CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/,
  DK: /^\d{8}$/,
  EE: /^\d{9}$/,
  EL: /^\d{9}$/, // Greece uses EL in VIES
  ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/,
  FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/,
  HR: /^\d{11}$/,
  HU: /^\d{8}$/,
  IE: /^(\d{7}[A-Z]{1,2}|\d[A-Z+*]\d{5}[A-Z])$/,
  IT: /^\d{11}$/,
  LT: /^(\d{9}|\d{12})$/,
  LU: /^\d{8}$/,
  LV: /^\d{11}$/,
  MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/,
  PL: /^\d{10}$/,
  PT: /^\d{9}$/,
  RO: /^\d{2,10}$/,
  SE: /^\d{12}$/,
  SI: /^\d{8}$/,
  SK: /^\d{10}$/,
  XI: /^(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/, // Northern Ireland protocol
};

export const EU_COUNTRIES = [
  { code: 'DE', name: 'Germany (Deutschland)' },
  { code: 'AT', name: 'Austria (Österreich)' },
  { code: 'NL', name: 'Netherlands (Nederland)' },
  { code: 'FR', name: 'France' },
  { code: 'BE', name: 'Belgium (België/Belgique)' },
  { code: 'IT', name: 'Italy (Italia)' },
  { code: 'ES', name: 'Spain (España)' },
  { code: 'PL', name: 'Poland (Polska)' },
  { code: 'SE', name: 'Sweden (Sverige)' },
  { code: 'DK', name: 'Denmark (Danmark)' },
  { code: 'FI', name: 'Finland (Suomi)' },
  { code: 'CZ', name: 'Czechia (Česko)' },
  { code: 'IE', name: 'Ireland' },
  { code: 'PT', name: 'Portugal' },
  { code: 'LU', name: 'Luxembourg' },
  { code: 'BG', name: 'Bulgaria' },
  { code: 'HR', name: 'Croatia' },
  { code: 'CY', name: 'Cyprus' },
  { code: 'EE', name: 'Estonia' },
  { code: 'EL', name: 'Greece (EL)' },
  { code: 'HU', name: 'Hungary' },
  { code: 'LV', name: 'Latvia' },
  { code: 'LT', name: 'Lithuania' },
  { code: 'MT', name: 'Malta' },
  { code: 'RO', name: 'Romania' },
  { code: 'SK', name: 'Slovakia' },
  { code: 'SI', name: 'Slovenia' },
  { code: 'XI', name: 'Northern Ireland (XI)' },
];

const VIES_REST_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const VIES_CACHE_TTL_MS = 15 * 60 * 1000;
const VIES_CACHE_MAX = 500;
const viesCache = new Map();

export function clearViesCache() {
  viesCache.clear();
}

function getCachedVies(key) {
  const entry = viesCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    viesCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedVies(key, value) {
  if (viesCache.size >= VIES_CACHE_MAX) {
    const oldestKey = viesCache.keys().next().value;
    if (oldestKey) viesCache.delete(oldestKey);
  }
  viesCache.set(key, { value, expiresAt: Date.now() + VIES_CACHE_TTL_MS });
}

/**
 * Normalizes a raw VAT ID string (strips spaces, dashes, dots, uppercases, maps GR -> EL).
 */
export function parseVatId(rawVatId) {
  if (typeof rawVatId !== 'string') {
    return { ok: false, error: 'VAT ID must be a non-empty string.' };
  }

  const cleaned = rawVatId.toUpperCase().replace(/[^A-Z0-9+*]/g, '');
  if (cleaned.length < 4) {
    return { ok: false, error: 'VAT ID is too short. Include the 2-letter EU country prefix (e.g. DE123456789).' };
  }

  let countryCode = cleaned.slice(0, 2);
  if (countryCode === 'GR') {
    countryCode = 'EL';
  }
  const vatNumber = cleaned.slice(2);
  const pattern = EU_VAT_PATTERNS[countryCode];

  if (!pattern) {
    return {
      ok: false,
      countryCode,
      vatNumber,
      normalized: `${countryCode}${vatNumber}`,
      error: `Unsupported EU VAT country prefix "${countryCode}".`,
    };
  }

  if (!pattern.test(vatNumber)) {
    return {
      ok: false,
      countryCode,
      vatNumber,
      normalized: `${countryCode}${vatNumber}`,
      error: `Invalid VAT ID format for ${countryCode}. Please check the number and try again.`,
    };
  }

  return {
    ok: true,
    countryCode,
    vatNumber,
    normalized: `${countryCode}${vatNumber}`,
  };
}

/**
 * Determines whether a validated EU VAT ID qualifies for intra-EU Reverse Charge
 * (cross-border B2B supply: customer country != store home country).
 */
export function isReverseChargeEligible(customerCountry, storeCountry, isValid) {
  if (!isValid) return false;
  const store = (storeCountry || 'DE').toUpperCase();
  const cust = (customerCountry || '').toUpperCase();
  return Boolean(cust && store && cust !== store);
}

/**
 * Performs a VAT validation via official EU VIES REST API or local mock mode.
 */
export async function validateVatWithVies(rawVatId, options = {}) {
  const {
    storeCountry = 'DE',
    requesterVatId = '',
    mode = process.env.VIES_MODE || 'live',
    timeoutMs = 8000,
    useCache = true,
    fetchImpl = fetch,
  } = options;

  const parsed = parseVatId(rawVatId);
  if (!parsed.ok) {
    return {
      valid: false,
      formatValid: false,
      reverseChargeEligible: false,
      vatId: parsed.normalized || String(rawVatId || '').trim(),
      countryCode: parsed.countryCode || '',
      vatNumber: parsed.vatNumber || '',
      companyName: '',
      companyAddress: '',
      consultationNumber: '',
      reason: parsed.error,
      source: 'format_check',
    };
  }

  if (mode === 'mock') {
    const isMockInvalid = parsed.vatNumber.endsWith('000');
    const valid = !isMockInvalid;
    const reverseCharge = isReverseChargeEligible(parsed.countryCode, storeCountry, valid);
    const consultationNumber = valid
      ? `WAPI-MOCK-${parsed.countryCode}-${Date.now().toString().slice(-6)}`
      : '';

    return {
      valid,
      formatValid: true,
      reverseChargeEligible: reverseCharge,
      vatId: parsed.normalized,
      countryCode: parsed.countryCode,
      vatNumber: parsed.vatNumber,
      companyName: valid ? `Example ${parsed.countryCode} B2B GmbH` : '',
      companyAddress: valid ? `Musterstraße 10, ${parsed.countryCode}` : '',
      consultationNumber,
      reason: valid
        ? reverseCharge
          ? 'Valid EU VAT ID. Cross-border Reverse Charge (0% VAT) applies.'
          : 'Valid domestic VAT ID. Local VAT applies for domestic orders.'
        : 'VAT ID was not found in the EU VIES registry.',
      source: 'vies_mock',
    };
  }

  const cacheKey = `${String(storeCountry).toUpperCase()}|${String(requesterVatId).toUpperCase()}|${parsed.normalized}`;
  if (useCache) {
    const cached = getCachedVies(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const payload = {
    countryCode: parsed.countryCode,
    vatNumber: parsed.vatNumber,
  };

  if (requesterVatId) {
    const reqParsed = parseVatId(requesterVatId);
    if (reqParsed.ok) {
      payload.requesterMemberStateCode = reqParsed.countryCode;
      payload.requesterNumber = reqParsed.vatNumber;
    }
  }

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(VIES_REST_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const err = new Error(`VIES API returned HTTP ${response.status}`);
        if (response.status >= 500 && attempt === 0) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw err;
      }

      const data = await response.json();
      const valid = Boolean(data.valid);
      const reverseCharge = isReverseChargeEligible(parsed.countryCode, storeCountry, valid);

      const result = {
        valid,
        formatValid: true,
        reverseChargeEligible: reverseCharge,
        vatId: parsed.normalized,
        countryCode: parsed.countryCode,
        vatNumber: parsed.vatNumber,
        companyName: data.name && data.name !== '---' ? String(data.name).trim() : '',
        companyAddress: data.address && data.address !== '---' ? String(data.address).replace(/\s+/g, ' ').trim() : '',
        consultationNumber: data.requestIdentifier ? String(data.requestIdentifier).trim() : '',
        reason: valid
          ? reverseCharge
            ? 'Valid EU VAT ID. Cross-border Reverse Charge (0% VAT) applies.'
            : 'Valid domestic VAT ID. Local VAT applies for domestic orders.'
          : 'VAT ID is not active in the EU VIES registry.',
        source: 'vies_live',
      };

      if (useCache) {
        setCachedVies(cacheKey, result);
      }
      return result;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    valid: false,
    formatValid: true,
    reverseChargeEligible: false,
    vatId: parsed.normalized,
    countryCode: parsed.countryCode,
    vatNumber: parsed.vatNumber,
    companyName: '',
    companyAddress: '',
    consultationNumber: '',
    viesUnavailable: true,
    reason: `EU VIES service temporarily unreachable (${lastErr?.name === 'AbortError' ? 'timeout' : lastErr?.message || 'network error'}). Please retry shortly.`,
    source: 'vies_error',
  };
}
