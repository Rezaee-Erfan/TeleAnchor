/**
 * TeleAnchor UI Primitives & Icons
 * Strict 1.75px stroke inline SVG icons (Lucide style). Zero emojis.
 */
(function () {
  const ICON_PATHS = {
    anchor: '<circle cx="12" cy="5" r="2.5"></circle><line x1="12" y1="7.5" x2="12" y2="21"></line><path d="M5 13H2a10 10 0 0 0 20 0h-3"></path>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>',
    check: '<polyline points="20 6 9 17 4 12"></polyline>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>',
    refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"></path><path d="M16 16h5v5"></path>',
    trash: '<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>',
    smartphone: '<rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect><line x1="12" y1="18" x2="12.01" y2="18"></line>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>',
    key: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"></path>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line>',
    sun: '<circle cx="12" cy="12" r="4"></circle><line x1="12" y1="2" x2="12" y2="4"></line><line x1="12" y1="20" x2="12" y2="22"></line><line x1="4.93" y1="4.93" x2="6.34" y2="6.34"></line><line x1="17.66" y1="17.66" x2="19.07" y2="19.07"></line><line x1="2" y1="12" x2="4" y2="12"></line><line x1="20" y1="12" x2="22" y2="12"></line><line x1="4.93" y1="19.07" x2="6.34" y2="17.66"></line><line x1="17.66" y1="6.34" x2="19.07" y2="4.93"></line>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>',
    x: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
    chevronRight: '<polyline points="9 18 15 12 9 6"></polyline>',
    edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>',
    activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>',
    clock: '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>',
  };

  function icon(name, extraClass) {
    const body = ICON_PATHS[name] || '';
    const cls = extraClass ? `icon ${extraClass}` : 'icon';
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  }

  // Theme management (Light-first default, persisted in localStorage)
  function getTheme() {
    return localStorage.getItem('ta_theme') === 'dark' ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) {
      btn.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon', 'icon-sm');
      btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    }
  }

  function initThemeToggle() {
    applyTheme(getTheme());
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) {
      btn.addEventListener('click', () => {
        const next = getTheme() === 'dark' ? 'light' : 'dark';
        localStorage.setItem('ta_theme', next);
        applyTheme(next);
      });
    }
  }

  // Primitive 1: Button loading helper
  function setButtonLoading(btn, loading, label) {
    if (!btn) return;
    if (loading) {
      if (!btn.dataset.origHtml) {
        btn.dataset.origHtml = btn.innerHTML;
      }
      btn.disabled = true;
      btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span>${label ? `<span>${label}</span>` : ''}`;
    } else {
      btn.disabled = false;
      if (btn.dataset.origHtml) {
        btn.innerHTML = btn.dataset.origHtml;
        delete btn.dataset.origHtml;
      }
    }
  }

  // Primitive 2: Input inline error helper
  function setFieldError(inputEl, errorEl, message) {
    if (inputEl) inputEl.classList.toggle('invalid', Boolean(message));
    if (errorEl) {
      errorEl.textContent = message || '';
      errorEl.classList.toggle('hidden', !message);
    }
  }

  // Primitive 4: Sheet / Modal helpers
  function openSheet(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
  }

  function closeSheet(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
  }

  let escapeBound = false;
  function bindSheetBackdrops() {
    document.querySelectorAll('.sheet-backdrop').forEach((backdrop) => {
      if (backdrop.dataset.bound) return;
      backdrop.dataset.bound = '1';
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          if (backdrop.id === 'ta-confirm-sheet' && backdrop._resolve) {
            backdrop._resolve(false);
            backdrop._resolve = null;
          }
          backdrop.classList.add('hidden');
        }
      });
    });
    if (!escapeBound) {
      escapeBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const open = Array.from(document.querySelectorAll('.sheet-backdrop:not(.hidden)'));
        const top = open[open.length - 1];
        if (!top) return;
        if (top.id === 'ta-confirm-sheet' && top._resolve) {
          top._resolve(false);
          top._resolve = null;
        }
        top.classList.add('hidden');
      });
    }
  }

  function confirmSheet(message, options = {}) {
    const confirmLabel = options.confirmLabel || 'Confirm';
    const cancelLabel = options.cancelLabel || 'Cancel';
    const danger = options.danger !== false;
    let backdrop = document.getElementById('ta-confirm-sheet');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'ta-confirm-sheet';
      backdrop.className = 'sheet-backdrop hidden';
      backdrop.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" style="max-width:380px;">
        <div class="sheet-handle"></div>
        <p id="ta-confirm-msg" style="margin:0 0 18px; font-size:14.5px; color:var(--text-primary);"></p>
        <div class="row">
          <button type="button" id="ta-confirm-cancel" class="btn btn-secondary" style="flex:1;"></button>
          <button type="button" id="ta-confirm-ok" class="btn btn-danger" style="flex:1;"></button>
        </div>
      </div>`;
      document.body.appendChild(backdrop);
      bindSheetBackdrops();
    }
    const msgEl = backdrop.querySelector('#ta-confirm-msg');
    const cancelBtn = backdrop.querySelector('#ta-confirm-cancel');
    const okBtn = backdrop.querySelector('#ta-confirm-ok');
    msgEl.textContent = message;
    cancelBtn.textContent = cancelLabel;
    okBtn.textContent = confirmLabel;
    okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    okBtn.style.flex = '1';

    return new Promise((resolve) => {
      if (backdrop._resolve) backdrop._resolve(false);
      const finish = (val) => {
        backdrop._resolve = null;
        backdrop.classList.add('hidden');
        resolve(val);
      };
      backdrop._resolve = resolve;
      cancelBtn.onclick = () => finish(false);
      okBtn.onclick = () => finish(true);
      backdrop.classList.remove('hidden');
      okBtn.focus();
    });
  }

  // Primitive 5: Toast
  let toastTimer = null;
  function toast(message) {
    let el = document.getElementById('ta-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ta-toast';
      el.className = 'toast hidden';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
  }

  // Signature 5/6-box OTP renderer
  function renderOtpBoxes(containerEl, code, loading, skeletonLen) {
    if (!containerEl) return;
    if (loading) {
      const count = skeletonLen === 6 ? 6 : 5;
      containerEl.style.gridTemplateColumns = `repeat(${count}, minmax(0, 1fr))`;
      containerEl.innerHTML = Array.from({ length: count })
        .map(() => '<div class="otp-cell skeleton" aria-hidden="true"></div>')
        .join('');
      return;
    }
    const valid = typeof code === 'string' && /^\d{5,6}$/.test(code);
    const digits = valid ? code.split('') : ['—', '—', '—', '—', '—'];
    containerEl.style.gridTemplateColumns = `repeat(${digits.length}, minmax(0, 1fr))`;
    containerEl.innerHTML = digits
      .map((d) => `<div class="otp-cell${valid ? ' filled' : ''}">${d}</div>`)
      .join('');
  }

  // Morphing Copy button helper (icon + label morphs to checkmark + Copied for 2s)
  async function copyWithMorph(text, btn, copiedLabel, defaultLabel) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(copiedLabel);
    if (!btn) return;
    const origClass = btn.className;
    btn.classList.remove('btn-secondary', 'btn-primary');
    btn.classList.add('btn-ok');
    btn.innerHTML = `${icon('check', 'icon-sm')}<span>${copiedLabel}</span>`;
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.className = origClass;
      btn.innerHTML = `${icon('copy', 'icon-sm')}<span>${defaultLabel}</span>`;
    }, 2000);
  }

  window.TA_UI = {
    icon,
    initThemeToggle,
    applyTheme,
    setButtonLoading,
    setFieldError,
    openSheet,
    closeSheet,
    bindSheetBackdrops,
    confirmSheet,
    toast,
    renderOtpBoxes,
    copyWithMorph,
  };
})();
