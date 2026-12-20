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
          width: 324px;
          background: linear-gradient(180deg, rgba(18, 20, 26, 0.97), rgba(8, 9, 12, 0.98));
          color: #f8fafc;
          border: 1px solid #2b2e3a;
          border-radius: 14px;
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.68), inset 0 1px 0 rgba(255, 255, 255, 0.06);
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
          font-weight: 650;
          font-size: 13px;
          letter-spacing: -0.01em;
        }
        .dot {
          width: 9px;
          height: 9px;
          border-radius: 50%;
          background: #34d399;
          box-shadow: 0 0 10px rgba(52, 211, 153, 0.65);
          flex-shrink: 0;
        }
        .dot.working {
          background: #c7d2fe;
          box-shadow: 0 0 10px rgba(199, 210, 254, 0.65);
          animation: pulse 1.2s ease-in-out infinite;
        }
        .dot.warn { background: #fbbf24; box-shadow: 0 0 10px rgba(251, 191, 36, 0.5); }
        .dot.err { background: #f87171; box-shadow: 0 0 10px rgba(248, 113, 113, 0.5); }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.35; }
        }
        .close {
          background: none;
          border: none;
          color: #848a9c;
          cursor: pointer;
          font-size: 16px;
          line-height: 1;
          padding: 2px 4px;
        }
        .close:hover { color: #f8fafc; }
        .msg {
          color: #e2e8f0;
          margin-bottom: 6px;
        }
        .sub {
          color: #848a9c;
          font-size: 11px;
          margin-bottom: 8px;
        }
        .manual {
          display: none;
          flex-direction: column;
          gap: 7px;
          margin-top: 8px;
          padding-top: 9px;
          border-top: 1px solid #1e202a;
        }
        .manual.show { display: flex; }
        input {
          width: 100%;
          box-sizing: border-box;
          background: #08090d;
          border: 1px solid #262933;
          color: #f8fafc;
          border-radius: 9px;
          padding: 8px 10px;
          font-size: 12px;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        input:focus { outline: none; border-color: rgba(74, 222, 128, 0.7); box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.14); }
        .row {
          display: flex;
          gap: 6px;
        }
        button.btn {
          flex: 1;
          background: linear-gradient(135deg, #4ade80, #16a34a);
          color: #03190c;
          border: none;
          border-radius: 9px;
          padding: 8px 10px;
          font-weight: 700;
          font-size: 12px;
          cursor: pointer;
          box-shadow: 0 3px 12px rgba(34, 197, 94, 0.28);
        }
        button.btn.secondary {
          background: #15171e;
          color: #c7ccd9;
          border: 1px solid #262933;
          box-shadow: none;
        }
        button.btn:hover { filter: brightness(1.07); }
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
