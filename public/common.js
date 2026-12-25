(function () {
  const { t } = window.TA_I18N;

  function formatRelativeAge(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    if (s < 5) return t('justNow');
    if (s < 60) return t('secondsAgo', { n: s });
    const m = Math.floor(s / 60);
    if (m < 60) return t('minutesAgo', { n: m });
    const h = Math.floor(m / 60);
    if (h < 24) return t('hoursAgo', { n: h });
    return t('daysAgo', { n: Math.floor(h / 24) });
  }

  function formatTimestamp(isoOrUnixSec) {
    if (!isoOrUnixSec) return t('never');
    const ms =
      typeof isoOrUnixSec === 'number'
        ? isoOrUnixSec * 1000
        : Date.parse(isoOrUnixSec);
    if (Number.isNaN(ms)) return t('unknown');
    try {
      const locale = window.TA_I18N.getLang() === 'fa' ? 'fa-IR' : 'en-US';
      return new Date(ms).toLocaleString(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return new Date(ms).toISOString().replace('T', ' ').slice(0, 16);
    }
  }

  function formatCountdown(iso) {
    if (!iso) return t('never');
    const diffSec = Math.floor((Date.parse(iso) - Date.now()) / 1000);
    if (Number.isNaN(diffSec)) return t('unknown');
    if (diffSec <= 0) return t('expired');
    if (diffSec < 60) return t('inSeconds', { n: diffSec });
    if (diffSec < 3600) return t('inMinutes', { n: Math.ceil(diffSec / 60) });
    if (diffSec < 86400) return t('inHours', { n: Math.ceil(diffSec / 3600) });
    return t('inDays', { n: Math.ceil(diffSec / 86400) });
  }

  function translateError(data) {
    if (!data) return t('err_generic');
    const code = data.code || data.error;
    if (code && typeof code === 'string') {
      const key = `err_${code}`;
      const translated = t(key, { n: data.retryAfterSeconds ?? data.seconds ?? '' });
      if (translated !== key) return translated;
    }
    return data.message || t('err_generic');
  }

  async function api(url, options = {}) {
    const opts = {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    let json = {};
    try {
      json = await res.json();
    } catch {
      json = {};
    }
    if (!res.ok) {
      const err = new Error(translateError(json));
      err.status = res.status;
      err.data = json;
      throw err;
    }
    return json;
  }

  function setNotice(el, type, message) {
    if (!el) return;
    if (!message) {
      el.className = 'notice hidden';
      el.textContent = '';
      return;
    }
    el.className = `notice notice-${type}`;
    el.textContent = message;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  window.TA = {
    api,
    formatRelativeAge,
    formatTimestamp,
    formatCountdown,
    translateError,
    setNotice,
    escapeHtml,
  };
})();
