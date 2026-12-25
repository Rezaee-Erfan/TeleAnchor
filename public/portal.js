(function () {
  const { t } = window.TA_I18N;
  const { api, formatRelativeAge, formatCountdown, setNotice, escapeHtml } = window.TA;
  const { icon, initThemeToggle, setButtonLoading, setFieldError, renderOtpBoxes, copyWithMorph } = window.TA_UI;

  const loginView = document.getElementById('login-view');
  const otpView = document.getElementById('otp-view');
  const logoutBtn = document.getElementById('logout-btn');
  const loginForm = document.getElementById('login-form');
  const loginSubmit = document.getElementById('login-submit');
  const accessKeyInput = document.getElementById('access-key-input');
  const loginError = document.getElementById('login-error');

  const switcherEl = document.getElementById('member-account-switcher');
  const memberNameEl = document.getElementById('member-name');
  const memberMetaEl = document.getElementById('member-meta');
  const statusChip = document.getElementById('account-status-chip');
  const otpNotice = document.getElementById('otp-notice');
  const otpBoxes = document.getElementById('otp-boxes');
  const progressWrap = document.getElementById('otp-progress-wrap');
  const progressBar = document.getElementById('otp-progress-bar');
  const otpAgeText = document.getElementById('otp-age-text');
  const copyBtn = document.getElementById('copy-otp-btn');
  const fetchBtn = document.getElementById('fetch-otp-btn');

  let member = null;
  let accounts = [];
  let selectedAccountId = null;
  let otpByAccount = new Map();
  let cooldownTimer = null;
  let cooldownRemaining = 0;
  let cooldownTotal = 15;
  let ageTimer = null;

  logoutBtn.innerHTML = icon('logout', 'icon-sm');
  copyBtn.innerHTML = `${icon('copy', 'icon-sm')}<span>${t('copyCode')}</span>`;

  function getSelectedAccount() {
    return accounts.find((a) => a.id === selectedAccountId) || accounts[0] || null;
  }

  function renderSwitcher() {
    if (accounts.length <= 1) {
      switcherEl.classList.add('hidden');
      switcherEl.innerHTML = '';
      return;
    }
    switcherEl.classList.remove('hidden');
    switcherEl.innerHTML = accounts
      .map((a) => {
        const dotClass = a.status === 'active' ? 'dot-ok' : a.status === 'expired' ? 'dot-danger' : 'dot-warn';
        const active = a.id === selectedAccountId ? ' active' : '';
        return `<button type="button" class="account-pill${active}" data-account-id="${escapeHtml(a.id)}">
          <span class="status-dot ${dotClass}"></span>
          <span>${escapeHtml(a.label)}</span>
        </button>`;
      })
      .join('');

    switcherEl.querySelectorAll('[data-account-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedAccountId = btn.dataset.accountId;
        renderSwitcher();
        renderHeaderAndOtp();
      });
    });
  }

  function renderOtpAge() {
    const current = otpByAccount.get(selectedAccountId);
    if (!current) {
      otpAgeText.textContent = cooldownRemaining > 0 ? t('cooldownLabel', { n: cooldownRemaining }) : '';
      return;
    }
    const age = Math.max(0, Math.floor(Date.now() / 1000) - current.receivedAt);
    const parts = [`${t('receivedLabel')}: ${formatRelativeAge(age)}`];
    if (current.cached) parts.push(t('cachedBadge'));
    if (cooldownRemaining > 0) parts.push(t('cooldownLabel', { n: cooldownRemaining }));
    otpAgeText.textContent = parts.join(' · ');
  }

  function renderHeaderAndOtp() {
    if (!member) return;
    memberNameEl.textContent = member.name;

    const metaParts = [];
    if (member.maxUses !== null) {
      const rem = Math.max(0, member.maxUses - member.usedCount);
      metaParts.push(t('usesRemaining', { r: rem, m: member.maxUses }));
    } else {
      metaParts.push(t('unlimited'));
    }
    if (member.expiresAt) {
      metaParts.push(`${t('expiresLabel')}: ${formatCountdown(member.expiresAt)}`);
    }
    memberMetaEl.textContent = metaParts.join(' · ');

    const acc = getSelectedAccount();
    if (!acc) {
      statusChip.className = 'chip chip-warn';
      statusChip.innerHTML = `<span class="status-dot dot-warn"></span><span>${escapeHtml(t('unlinked'))}</span>`;
      setNotice(otpNotice, 'warn', t('noAccountsAssigned'));
      fetchBtn.disabled = true;
      renderOtpBoxes(otpBoxes, null, false);
      copyBtn.classList.add('hidden');
      return;
    }

    const ok = acc.status === 'active';
    statusChip.className = `chip ${ok ? 'chip-ok' : 'chip-danger'}`;
    statusChip.innerHTML = `<span class="status-dot ${ok ? 'dot-ok' : 'dot-danger'}"></span><span>${escapeHtml(t(acc.status))}</span>`;
    setNotice(otpNotice, ok ? '' : 'warn', ok ? '' : t('accountExpiredNote'));

    const currentOtp = otpByAccount.get(acc.id);
    if (currentOtp) {
      renderOtpBoxes(otpBoxes, currentOtp.code, false);
      copyBtn.classList.remove('hidden');
    } else {
      renderOtpBoxes(otpBoxes, null, false);
      copyBtn.classList.add('hidden');
    }
    renderOtpAge();
  }

  function startCooldown(seconds) {
    clearInterval(cooldownTimer);
    cooldownTotal = Math.max(1, seconds);
    cooldownRemaining = seconds;
    progressWrap.classList.remove('hidden');
    fetchBtn.disabled = true;

    const tick = () => {
      if (cooldownRemaining <= 0) {
        clearInterval(cooldownTimer);
        progressWrap.classList.add('hidden');
        fetchBtn.disabled = false;
        renderOtpAge();
        return;
      }
      progressBar.style.width = `${Math.max(0, Math.min(100, (cooldownRemaining / cooldownTotal) * 100))}%`;
      renderOtpAge();
      cooldownRemaining -= 1;
    };
    tick();
    cooldownTimer = setInterval(tick, 1000);
  }

  function showPortal(data) {
    member = data.member;
    accounts = data.accounts || [];
    if (!selectedAccountId || !accounts.some((a) => a.id === selectedAccountId)) {
      selectedAccountId = accounts[0]?.id ?? null;
    }
    loginView.classList.add('hidden');
    otpView.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
    setFieldError(accessKeyInput, loginError, '');
    renderSwitcher();
    renderHeaderAndOtp();
    clearInterval(ageTimer);
    ageTimer = setInterval(renderOtpAge, 1000);
  }

  function showLogin() {
    member = null;
    accounts = [];
    selectedAccountId = null;
    otpByAccount.clear();
    clearInterval(cooldownTimer);
    clearInterval(ageTimer);
    otpView.classList.add('hidden');
    logoutBtn.classList.add('hidden');
    loginView.classList.remove('hidden');
  }

  async function doLogin(accessKey) {
    setFieldError(accessKeyInput, loginError, '');
    setButtonLoading(loginSubmit, true, t('signInBtn'));
    try {
      const res = await api('/api/member/login', {
        method: 'POST',
        body: { accessKey },
      });
      accessKeyInput.value = '';
      showPortal(res);
    } catch (err) {
      setFieldError(accessKeyInput, loginError, err.message);
    } finally {
      setButtonLoading(loginSubmit, false);
    }
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = accessKeyInput.value.trim();
    if (!key) return;
    await doLogin(key);
  });

  fetchBtn.addEventListener('click', async () => {
    const acc = getSelectedAccount();
    if (!acc) return;
    setNotice(otpNotice, '', '');
    renderOtpBoxes(otpBoxes, null, true);
    copyBtn.classList.add('hidden');
    setButtonLoading(fetchBtn, true, t('fetchingCode'));
    try {
      const res = await api('/api/member/otp', {
        method: 'POST',
        body: { accountId: acc.id },
      });
      otpByAccount.set(acc.id, res);
      if (res.member && member) member = { ...member, ...res.member };
      acc.status = 'active';
      renderSwitcher();
      renderHeaderAndOtp();
      startCooldown(res.cooldownSeconds || 15);
    } catch (err) {
      renderOtpBoxes(otpBoxes, otpByAccount.get(acc.id)?.code ?? null, false);
      if (err.status === 401) {
        showLogin();
        setFieldError(accessKeyInput, loginError, err.message);
        return;
      }
      if (err.data?.code === 'session_expired') {
        acc.status = 'expired';
        renderSwitcher();
      }
      setNotice(otpNotice, 'error', err.message);
      if (err.data?.retryAfterSeconds) startCooldown(err.data.retryAfterSeconds);
    } finally {
      setButtonLoading(fetchBtn, false);
      if (cooldownRemaining > 0) fetchBtn.disabled = true;
    }
  });

  copyBtn.addEventListener('click', () => {
    const current = otpByAccount.get(selectedAccountId);
    if (current?.code) {
      copyWithMorph(current.code, copyBtn, t('copied'), t('copyCode'));
    }
  });

  logoutBtn.addEventListener('click', async () => {
    try {
      await api('/api/member/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    showLogin();
  });

  document.addEventListener('ta:langchange', () => {
    copyBtn.innerHTML = `${icon('copy', 'icon-sm')}<span>${t('copyCode')}</span>`;
    if (member) renderHeaderAndOtp();
  });

  async function init() {
    initThemeToggle();
    window.TA_I18N.init();

    const hash = window.location.hash || '';
    const match = hash.match(/key=([^&]+)/i);
    let hashKey = '';
    if (match && match[1]) {
      hashKey = decodeURIComponent(match[1]).trim();
      accessKeyInput.value = hashKey;
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    try {
      const me = await api('/api/member/me');
      if (me && me.member) {
        showPortal(me);
        return;
      }
    } catch {
      // not signed in
    }

    if (hashKey) await doLogin(hashKey);
  }

  init();
})();
