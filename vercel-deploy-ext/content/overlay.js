// Shared floating HUD overlay injected on Vercel pages during automated setup.
(function () {
  if (window.__vgHud) return;

  const HOST_ID = 'vg-deploy-hud-host';

  function ensureHud() {
    let host = document.getElementById(HOST_ID);
    if (host) return host.__api;

    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
    const shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        .card {
          width: 320px;
          background: #0d1117;
          color: #e6edf3;
          border: 1px solid #30363d;
          border-radius: 12px;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
          padding: 14px 16px;
          font-size: 13px;
          line-height: 1.45;
        }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 8px;
        }
        .title {
          display: flex;
          align-items: center;
          gap: 8px;
          font-weight: 600;
          font-size: 13px;
        }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #22d399;
          flex-shrink: 0;
        }
        .dot.working {
          background: #58a6ff;
          animation: pulse 1.2s ease-in-out infinite;
        }
        .dot.warn { background: #d29922; }
        .dot.err { background: #f85149; }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.35; }
        }
        .close {
          background: none;
          border: none;
          color: #8b949e;
          cursor: pointer;
          font-size: 16px;
          line-height: 1;
          padding: 2px 4px;
        }
        .close:hover { color: #e6edf3; }
        .msg {
          color: #c9d1d9;
          margin-bottom: 8px;
        }
        .sub {
          color: #8b949e;
          font-size: 11px;
          margin-bottom: 8px;
        }
        .manual {
          display: none;
          flex-direction: column;
          gap: 6px;
          margin-top: 8px;
          padding-top: 8px;
          border-top: 1px solid #21262d;
        }
        .manual.show { display: flex; }
        input {
          width: 100%;
          box-sizing: border-box;
          background: #161b22;
          border: 1px solid #30363d;
          color: #e6edf3;
          border-radius: 6px;
          padding: 7px 9px;
          font-size: 12px;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        input:focus { outline: none; border-color: #22d399; }
        .row {
          display: flex;
          gap: 6px;
        }
        button.btn {
          flex: 1;
          background: #22d399;
          color: #062118;
          border: none;
          border-radius: 6px;
          padding: 7px 10px;
          font-weight: 600;
          font-size: 12px;
          cursor: pointer;
        }
        button.btn.secondary {
          background: #21262d;
          color: #c9d1d9;
        }
        button.btn:hover { filter: brightness(1.08); }
      </style>
      <div class="card">
        <div class="header">
          <div class="title">
            <span class="dot working" id="vg-dot"></span>
            <span>Vercel → GitHub Setup</span>
          </div>
          <button class="close" id="vg-close" title="Hide overlay">&times;</button>
        </div>
        <div class="msg" id="vg-msg">Starting...</div>
        <div class="sub" id="vg-sub"></div>
        <div class="manual" id="vg-manual">
          <input type="text" id="vg-token-input" placeholder="Paste generated Vercel token here..." />
          <div class="row">
            <button class="btn" id="vg-submit">Continue with Token</button>
            <button class="btn secondary" id="vg-cancel">Cancel</button>
          </div>
        </div>
      </div>
    `;

    const dot = shadow.getElementById('vg-dot');
    const msgEl = shadow.getElementById('vg-msg');
    const subEl = shadow.getElementById('vg-sub');
    const manualEl = shadow.getElementById('vg-manual');
    const inputEl = shadow.getElementById('vg-token-input');
    const submitBtn = shadow.getElementById('vg-submit');
    const cancelBtn = shadow.getElementById('vg-cancel');
    const closeBtn = shadow.getElementById('vg-close');

    let onManualSubmit = null;
    let onCancel = null;

    closeBtn.addEventListener('click', () => host.remove());
    submitBtn.addEventListener('click', () => {
      const val = inputEl.value.trim();
      if (val && typeof onManualSubmit === 'function') {
        onManualSubmit(val);
      }
    });
    cancelBtn.addEventListener('click', () => {
      if (typeof onCancel === 'function') onCancel();
      host.remove();
    });

    const api = {
      update({ state = 'working', message = '', sub = '', showManual = false } = {}) {
        dot.className = `dot ${state}`;
        msgEl.textContent = message;
        subEl.textContent = sub || '';
        manualEl.classList.toggle('show', Boolean(showManual));
      },
      setHandlers({ onSubmit, onCancelJob } = {}) {
        onManualSubmit = onSubmit || null;
        onCancel = onCancelJob || null;
      },
      remove() {
        host.remove();
      },
    };

    host.__api = api;
    document.documentElement.appendChild(host);
    return api;
  }

  window.__vgHud = {
    show(opts) {
      const hud = ensureHud();
      hud.update(opts);
      return hud;
    },
    hide() {
      const host = document.getElementById(HOST_ID);
      if (host) host.remove();
    },
  };
})();
