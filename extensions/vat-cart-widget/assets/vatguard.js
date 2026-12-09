(function () {
  function initWidget(root) {
    const input = root.querySelector('.vatguard-input');
    const button = root.querySelector('[data-vatguard-submit]');
    const status = root.querySelector('[data-vatguard-status]');
    const proxyUrl = root.getAttribute('data-proxy-url') || '/apps/vatguard/validate';
    const customerId = root.getAttribute('data-customer-id') || '';
    const customerEmail = root.getAttribute('data-customer-email') || '';

    if (!input || !button || !status) return;

    function setStatus(text, type) {
      status.textContent = text;
      status.className = 'vatguard-status' + (type ? ' vatguard-status--' + type : '');
    }

    button.addEventListener('click', async () => {
      const vatId = input.value.trim().toUpperCase();
      if (!vatId) {
        setStatus('Please enter a valid EU VAT ID (e.g. DE123456789).', 'err');
        return;
      }

      button.disabled = true;
      setStatus('Verifying with EU VIES...', '');

      try {
        const res = await fetch(proxyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vatId, customerId, customerEmail }),
        });
        const data = await res.json();

        if (!res.ok || !data.valid) {
          setStatus(data.reason || data.error || 'VAT ID could not be verified.', 'err');
          return;
        }

        // Persist verified VAT proof to Shopify cart attributes so it attaches to the order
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

        setStatus(
          data.reverseChargeEligible
            ? 'Verified (' + data.vatId + '). Reverse Charge (0% VAT) applied.'
            : 'Verified (' + data.vatId + '). Domestic VAT rules apply.',
          'ok'
        );
      } catch (_err) {
        setStatus('Unable to verify VAT ID right now. Please try again.', 'err');
      } finally {
        button.disabled = false;
      }
    });
  }

  document.querySelectorAll('[data-vatguard-widget]').forEach(initWidget);
})();
