// Automates Vercel access token creation on vercel.com/account(/settings)/tokens
// when a pending setup job exists in chrome.storage.local.
(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function setNativeValue(el, value) {
    const proto =
      el.tagName === 'SELECT'
        ? HTMLSelectElement.prototype
        : el.tagName === 'TEXTAREA'
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  function findButtonByText(patterns) {
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
    for (const pat of patterns) {
      const btn = buttons.find((b) => pat.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
      if (btn) return btn;
    }
    return null;
  }

  function findTokenNameInput() {
    const inputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type])')).filter(isVisible);
    return (
      inputs.find((i) => /token|name|description|note/i.test(`${i.placeholder} ${i.name} ${i.id} ${i.getAttribute('aria-label') || ''}`)) ||
      inputs.find((i) => {
        const label = i.id ? document.querySelector(`label[for="${CSS.escape(i.id)}"]`) : i.closest('label');
        return label && /name|token|description/i.test(label.textContent || '');
      }) ||
      null
    );
  }

  async function trySelectOption(labelRegex, preferredTextRegex) {
    // Native <select>
    const selects = Array.from(document.querySelectorAll('select')).filter(isVisible);
    for (const sel of selects) {
      const label = sel.id ? document.querySelector(`label[for="${CSS.escape(sel.id)}"]`) : sel.closest('label');
      const context = `${label?.textContent || ''} ${sel.name || ''} ${sel.getAttribute('aria-label') || ''}`;
      if (!labelRegex.test(context)) continue;
      const opt = Array.from(sel.options).find((o) => preferredTextRegex.test(o.text) || preferredTextRegex.test(o.value));
      if (opt) {
        setNativeValue(sel, opt.value);
        return true;
      }
    }

    // Radix / custom combobox button
    const triggers = Array.from(document.querySelectorAll('button[role="combobox"], button[aria-haspopup="listbox"]')).filter(isVisible);
    for (const trig of triggers) {
      const parentText = (trig.closest('div')?.parentElement?.innerText || '').slice(0, 120);
      if (!labelRegex.test(`${trig.getAttribute('aria-label') || ''} ${parentText}`)) continue;
      trig.click();
      await sleep(300);
      const options = Array.from(document.querySelectorAll('[role="option"], [role="listbox"] li, [role="listbox"] button')).filter(isVisible);
      const match = options.find((o) => preferredTextRegex.test(o.innerText || ''));
      if (match) {
        match.click();
        await sleep(200);
        return true;
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }

    return false;
  }

  function extractTokenFromDom(tokenName) {
    // Check visible inputs/code/readonly fields inside dialogs or on page
    const candidates = Array.from(document.querySelectorAll('input[readonly], input[type="text"], code, pre')).filter(isVisible);
    for (const el of candidates) {
      const raw = (el.tagName === 'INPUT' ? el.value : el.textContent || '').trim();
      if (!raw || raw === tokenName) continue;
      // Vercel tokens are typically 24-120 chars, alphanumeric / underscore, often prefixed with vcp_ or vck_ or plain 24-char token
      if (/^(vcp_|vck_)[A-Za-z0-9_-]{16,}$/.test(raw)) return raw;
      // Inside a dialog/modal mentioning "token" or "copy" or "won't be shown again"
      const dialog = el.closest('[role="dialog"], [data-testid*="modal" i], .modal');
      if (dialog && /copy|won't be shown|created|secret/i.test(dialog.innerText || '')) {
        if (/^[A-Za-z0-9_-]{20,160}$/.test(raw) && !/\s/.test(raw)) return raw;
      }
    }
    return '';
  }

  function expirationToRegex(expiration) {
    switch (expiration) {
      case 'never':
        return /no\s*expiration|never/i;
      case '30d':
        return /30\s*days|1\s*month/i;
      case '90d':
        return /90\s*days|3\s*months/i;
      case '1y':
      default:
        return /1\s*year|365\s*days|12\s*months/i;
    }
  }

  async function submitToken(token, hud) {
    hud.update({
      state: 'working',
      message: 'Token captured! Configuring GitHub secrets & workflow...',
      sub: 'Copying backup to clipboard...',
      showManual: false,
    });

    try {
      await navigator.clipboard.writeText(token);
    } catch {
      // Clipboard write may fail if tab lost focus; background flow still proceeds.
    }

    chrome.runtime.sendMessage({ type: 'VERCEL_TOKEN_CAPTURED', token }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        hud.update({
          state: 'err',
          message: `GitHub setup failed: ${res?.error || chrome.runtime.lastError?.message || 'Unknown error'}`,
          sub: 'Your token was copied to clipboard. Check popup details.',
          showManual: false,
        });
        return;
      }

      hud.update({
        state: 'done',
        message: 'Done! Secrets & workflow uploaded to GitHub.',
        sub: res.repoFullName ? `Repo: ${res.repoFullName} · Clipboard cleared.` : 'Clipboard cleared. You can close this tab.',
        showManual: false,
      });

      setTimeout(() => {
        navigator.clipboard?.writeText('').catch(() => {});
      }, 1500);
    });
  }

  async function runAutomation() {
    const { pendingJob } = await chrome.storage.local.get('pendingJob');
    if (!pendingJob || pendingJob.status !== 'awaiting_token') return;

    // Ignore stale jobs older than 15 minutes
    if (Date.now() - (pendingJob.createdAt || 0) > 15 * 60 * 1000) return;

    const hud = window.__vgHud.show({
      state: 'working',
      message: 'Preparing Vercel token creation...',
      sub: `Project: ${pendingJob.repoFullName}`,
      showManual: true,
    });

    let completed = false;
    const finishOnce = (token) => {
      if (completed || !token) return;
      completed = true;
      observer.disconnect();
      submitToken(token, hud);
    };

    hud.setHandlers({
      onSubmit: (manualToken) => finishOnce(manualToken),
      onCancelJob: () => {
        observer.disconnect();
        chrome.runtime.sendMessage({ type: 'CANCEL_PENDING_JOB' });
      },
    });

    const tokenName = pendingJob.tokenName || `gh-${(pendingJob.projectName || 'deploy').toLowerCase().replace(/[^a-z0-9-]/g, '-')}`;

    const observer = new MutationObserver(() => {
      const found = extractTokenFromDom(tokenName);
      if (found) finishOnce(found);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    await sleep(900);

    // Step 1: If the form input isn't visible yet, click "Create" / "Create Token"
    let nameInput = findTokenNameInput();
    if (!nameInput) {
      const openBtn = findButtonByText([/^create\s*token$/i, /^create$/i, /new\s*token/i]);
      if (openBtn) {
        hud.update({
          state: 'working',
          message: 'Opening Create Token dialog...',
          sub: `Token name: ${tokenName}`,
          showManual: true,
        });
        openBtn.click();
        await sleep(700);
        nameInput = findTokenNameInput();
      }
    }

    if (!nameInput) {
      hud.update({
        state: 'warn',
        message: 'Could not auto-find the Token Name field.',
        sub: 'Create the token manually in this page — I will auto-capture it or paste it below.',
        showManual: true,
      });
      return;
    }

    // Step 2: Fill token name
    hud.update({
      state: 'working',
      message: `Filling token name "${tokenName}"...`,
      sub: 'Attempting to select scope & expiration...',
      showManual: true,
    });
    setNativeValue(nameInput, tokenName);
    await sleep(300);

    // Step 3: Attempt scope selection (team slug or Full Account)
    const scopeRegex = pendingJob.teamSlug
      ? new RegExp(`${pendingJob.teamSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|full\\s*account`, 'i')
      : /full\s*account/i;
    const scopeSelected = await trySelectOption(/scope|team|account/i, scopeRegex);

    // Step 4: Attempt expiration selection
    const expSelected = await trySelectOption(/expir/i, expirationToRegex(pendingJob.tokenExpiration || 'never'));

    if (!scopeSelected || !expSelected) {
      hud.update({
        state: 'warn',
        message: 'Almost ready — verify Scope & Expiration, then click Create.',
        sub: 'As soon as the token appears I will capture it automatically, or paste it below.',
        showManual: true,
      });
      return;
    }

    // Step 5: Click submit/create button inside modal/form
    await sleep(250);
    const submitBtn = findButtonByText([/^create\s*token$/i, /^create$/i]);
    if (submitBtn && !submitBtn.disabled) {
      hud.update({
        state: 'working',
        message: 'Creating token and waiting for value...',
        sub: 'You can also paste it below if Vercel asks to re-authenticate.',
        showManual: true,
      });
      submitBtn.click();
    } else {
      hud.update({
        state: 'warn',
        message: 'Click Create to finish generating the token.',
        sub: 'I will auto-capture it when displayed, or paste it below.',
        showManual: true,
      });
    }
  }

  runAutomation().catch((err) => {
    console.warn('[vercel-deploy-ext] token automation warning:', err);
  });
})();
