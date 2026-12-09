(function () {
  const I18N = {
    en: {
      empty: 'Please enter a valid EU VAT ID (e.g. NL820646660B01).',
      verifying: 'Verifying live with EU VIES...',
      invalid: 'VAT ID could not be verified in EU VIES.',
      networkError: 'Unable to verify VAT ID right now. Please try again.',
      verifiedReverse: (vat, company) =>
        `✓ Verified (${vat}${company ? ' · ' + company : ''}). 0% EU Reverse Charge applied.`,
      verifiedDomestic: (vat, company) =>
        `✓ Verified (${vat}${company ? ' · ' + company : ''}). Domestic VAT rules apply.`,
      badgeReverse: '0% Reverse Charge',
      badgeValid: 'VIES Verified',
      remove: 'Remove',
      removed: 'VAT ID removed from cart.',
    },
    de: {
      empty: 'Bitte gib eine gültige EU-USt-IdNr. ein (z. B. NL820646660B01).',
      verifying: 'Live-Prüfung über EU-VIES läuft...',
      invalid: 'USt-IdNr. konnte im EU-VIES-System nicht bestätigt werden.',
      networkError: 'Prüfung derzeit nicht möglich. Bitte erneut versuchen.',
      verifiedReverse: (vat, company) =>
        `✓ Bestätigt (${vat}${company ? ' · ' + company : ''}). 0 % Reverse Charge angewendet.`,
      verifiedDomestic: (vat, company) =>
        `✓ Bestätigt (${vat}${company ? ' · ' + company : ''}). Inländische MwSt. gilt.`,
      badgeReverse: '0 % Reverse Charge',
      badgeValid: 'VIES geprüft',
      remove: 'Entfernen',
      removed: 'USt-IdNr. aus dem Warenkorb entfernt.',
    },
    fr: {
      empty: 'Veuillez saisir un numéro de TVA UE valide (ex. NL820646660B01).',
      verifying: 'Vérification en direct via EU VIES...',
      invalid: 'Impossible de valider ce numéro de TVA dans EU VIES.',
      networkError: 'Vérification indisponible pour le moment. Veuillez réessayer.',
      verifiedReverse: (vat, company) =>
        `✓ Validé (${vat}${company ? ' · ' + company : ''}). Autoliquidation 0 % TVA appliquée.`,
      verifiedDomestic: (vat, company) =>
        `✓ Validé (${vat}${company ? ' · ' + company : ''}). TVA nationale applicable.`,
      badgeReverse: '0 % Autoliquidation',
      badgeValid: 'VIES vérifié',
      remove: 'Supprimer',
      removed: 'Numéro de TVA retiré du panier.',
    },
    nl: {
      empty: 'Vul een geldig EU btw-nummer in (bijv. DE123456789).',
      verifying: 'Live controle via EU VIES...',
      invalid: 'Btw-nummer kon niet worden bevestigd in EU VIES.',
      networkError: 'Controle momenteel niet mogelijk. Probeer het opnieuw.',
      verifiedReverse: (vat, company) =>
        `✓ Bevestigd (${vat}${company ? ' · ' + company : ''}). 0% btw verlegd toegepast.`,
      verifiedDomestic: (vat, company) =>
        `✓ Bevestigd (${vat}${company ? ' · ' + company : ''}). Binnenlandse btw van toepassing.`,
      badgeReverse: '0% Btw verlegd',
      badgeValid: 'VIES geverifieerd',
      remove: 'Verwijderen',
      removed: 'Btw-nummer verwijderd uit winkelwagen.',
    },
  };

  function initWidget(root) {
    const input = root.querySelector('.vatguard-input');
    const button = root.querySelector('[data-vatguard-submit]');
    const status = root.querySelector('[data-vatguard-status]');
    const badge = root.querySelector('[data-vatguard-badge]');
    const proxyUrl = root.getAttribute('data-proxy-url') || '/apps/vatguard/validate';
    const customerId = root.getAttribute('data-customer-id') || '';
    const customerEmail = root.getAttribute('data-customer-email') || '';
    const isPreview = root.getAttribute('data-preview') === 'true';

    if (!input || !button || !status) return;

    function getStrings() {
      const lang = (root.getAttribute('data-lang') || 'en').toLowerCase().slice(0, 2);
      return I18N[lang] || I18N.en;
    }

    function setBadge(text) {
      if (!badge) return;
      if (!text) {
        badge.hidden = true;
        return;
      }
      badge.textContent = text;
      badge.hidden = false;
    }

    let lastVerifiedData = null;

    function renderVerified(data) {
      const t = getStrings();
      setBadge(data.reverseChargeEligible ? t.badgeReverse : t.badgeValid);
      setStatus(
        data.reverseChargeEligible
          ? t.verifiedReverse(data.vatId, data.companyName)
          : t.verifiedDomestic(data.vatId, data.companyName),
        'ok',
        true
      );
    }

    const langObserver = new MutationObserver(() => {
      if (lastVerifiedData) {
        renderVerified(lastVerifiedData);
      }
    });
    langObserver.observe(root, { attributes: true, attributeFilter: ['data-lang'] });

    function setStatus(text, type, showClear) {
      status.innerHTML = '';
      const span = document.createElement('span');
      span.textContent = text;
      span.className = type ? 'vatguard-status--' + type : '';
      status.appendChild(span);

      if (showClear) {
        const t = getStrings();
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'vatguard-clear';
        clearBtn.textContent = t.remove;
        clearBtn.addEventListener('click', async () => {
          lastVerifiedData = null;
          input.value = '';
          setBadge('');
          if (!isPreview) {
            try {
              await fetch('/cart/update.js', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  attributes: {
                    'EU VAT ID': '',
                    'VIES Validated': '',
                    'VIES Consultation Number': '',
                    'EU Reverse Charge': '',
                  },
                }),
              });
            } catch (_e) {}
          }
          setStatus(t.removed, '', false);
        });
        status.appendChild(clearBtn);
      }
    }

    async function runValidation() {
      const t = getStrings();
      const vatId = input.value.trim().toUpperCase();
      if (!vatId) {
        setBadge('');
        setStatus(t.empty, 'err', false);
        return;
      }

      button.disabled = true;
      setStatus(t.verifying, '', false);

      try {
        const res = await fetch(proxyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vatId, customerId, customerEmail }),
        });
        const data = await res.json();

        if (!res.ok || !data.valid) {
          setBadge('');
          setStatus(data.reason || data.error || t.invalid, 'err', false);
          return;
        }

        if (!isPreview) {
          await fetch('/cart/update.js', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              attributes: {
                'EU VAT ID': data.vatId,
                'VIES Validated': 'YES',
                'VIES Consultation Number': data.consultationNumber || '',
                'EU Reverse Charge': data.reverseChargeEligible ? 'YES (0% VAT)' : 'NO (Domestic)',
              },
            }),
          });
        }

        lastVerifiedData = data;
        renderVerified(data);
      } catch (_err) {
        setBadge('');
        setStatus(t.networkError, 'err', false);
      } finally {
        button.disabled = false;
      }
    }

    button.addEventListener('click', runValidation);
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        runValidation();
      }
    });
  }

  document.querySelectorAll('[data-vatguard-widget]').forEach(initWidget);
})();
