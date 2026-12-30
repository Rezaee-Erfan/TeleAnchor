(function () {
  const { t } = window.TA_I18N;
  const { api, formatRelativeAge, formatCountdown, setNotice, escapeHtml } = window.TA;
  const { icon, initThemeToggle, setButtonLoading, setFieldError, renderOtpBoxes, copyWithMorph } = window.TA_UI;

  const loginScreen = document.getElementById('login-screen');
  const memberView = document.getElementById('member-view');
  const ownerDashboard = document.getElementById('owner-dashboard');
  const logoutBtn = document.getElementById('logout-btn');
  const loginForm = document.getElementById('login-form');
  const loginSubmit = document.getElementById('login-submit');
  const credentialInput = document.getElementById('credential-input');
  const loginError = document.getElementById('login-error');

  const switcherEl = document.getElementById('member-account-switcher');
  const memberNameEl = document.getElementById('member-name');
  const memberMetaEl = document.getElementById('member-meta');
  const statusChip = document.getElementById('account-status-chip');
  const otpNotice = document.getElementById('otp-notice');
  const memberWarmupBanner = document.getElementById('member-warmup-banner');
  const memberUniqueHint = document.getElementById('member-unique-hint');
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
  let cooldownUntilByAccount = new Map();
  let cooldownTotalByAccount = new Map();
  let cooldownTimer = null;
  let ageTimer = null;

  function getAccountCooldownRemaining(accountId) {
    if (!accountId) return 0;
    const until = cooldownUntilByAccount.get(accountId) || 0;
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  }

  function hasAnyActiveCooldown() {
    const now = Date.now();
    for (const until of cooldownUntilByAccount.values()) {
      if (until > now) return true;
    }
    return false;
  }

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
    const rem = getAccountCooldownRemaining(selectedAccountId);
    const current = otpByAccount.get(selectedAccountId);
    if (!current) {
      otpAgeText.textContent = rem > 0 ? t('cooldownLabel', { n: rem }) : '';
      return;
    }
    const age = Math.max(0, Math.floor(Date.now() / 1000) - current.receivedAt);
    const parts = [`${t('receivedLabel')}: ${formatRelativeAge(age)}`];
    if (current.cached) parts.push(t('cachedBadge'));
    if (rem > 0) parts.push(t('cooldownLabel', { n: rem }));
    otpAgeText.textContent = parts.join(' · ');
  }

  function syncCooldownUi() {
    const acc = getSelectedAccount();
    if (!acc) {
      progressWrap.classList.add('hidden');
      fetchBtn.disabled = true;
      return;
    }
    const rem = getAccountCooldownRemaining(acc.id);
    if (rem <= 0) {
      progressWrap.classList.add('hidden');
      if (!fetchBtn.dataset.origHtml) fetchBtn.disabled = false;
      return;
    }
    const total = Math.max(1, cooldownTotalByAccount.get(acc.id) || 15);
    progressWrap.classList.remove('hidden');
    progressBar.style.width = `${Math.max(0, Math.min(100, (rem / total) * 100))}%`;
    fetchBtn.disabled = true;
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

    if (acc.warmupStatus === 'warming') {
      memberWarmupBanner.className = 'warmup-banner';
      memberWarmupBanner.innerHTML = `${icon('clock', 'icon-sm')}<span>${escapeHtml(t('warmupMemberHint'))}</span>`;
    } else {
      memberWarmupBanner.className = 'warmup-banner hidden';
      memberWarmupBanner.innerHTML = '';
    }

    const currentOtp = otpByAccount.get(acc.id);
    if (currentOtp) {
      renderOtpBoxes(otpBoxes, currentOtp.code, false);
      copyBtn.classList.remove('hidden');
      memberUniqueHint.classList.remove('hidden');
    } else {
      renderOtpBoxes(otpBoxes, null, false);
      copyBtn.classList.add('hidden');
      memberUniqueHint.classList.add('hidden');
    }
    renderOtpAge();
    syncCooldownUi();
  }

  function startCooldown(accountId, seconds) {
    if (!accountId || seconds <= 0) return;
    cooldownTotalByAccount.set(accountId, Math.max(1, seconds));
    cooldownUntilByAccount.set(accountId, Date.now() + seconds * 1000);
    syncCooldownUi();
    renderOtpAge();
    if (!cooldownTimer) {
      cooldownTimer = setInterval(() => {
        syncCooldownUi();
        renderOtpAge();
        if (!hasAnyActiveCooldown()) {
          clearInterval(cooldownTimer);
          cooldownTimer = null;
        }
      }, 1000);
    }
  }

  function showMemberPortal(data) {
    member = data.member;
    accounts = data.accounts || [];
    if (!selectedAccountId || !accounts.some((a) => a.id === selectedAccountId)) {
      selectedAccountId = accounts[0]?.id ?? null;
    }
    loginScreen.classList.add('hidden');
    ownerDashboard.classList.add('hidden');
    memberView.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
    setFieldError(credentialInput, loginError, '');
    renderSwitcher();
    renderHeaderAndOtp();
    clearInterval(ageTimer);
    ageTimer = setInterval(renderOtpAge, 1000);
  }

  function showOwnerView() {
    loginScreen.classList.add('hidden');
    memberView.classList.add('hidden');
    ownerDashboard.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
    setFieldError(credentialInput, loginError, '');
    if (typeof window.TA_OWNER_BOOT === 'function') {
      window.TA_OWNER_BOOT();
    }
  }

  function showLogin() {
    member = null;
    accounts = [];
    selectedAccountId = null;
    otpByAccount.clear();
    cooldownUntilByAccount.clear();
    cooldownTotalByAccount.clear();
    clearInterval(cooldownTimer);
    cooldownTimer = null;
    clearInterval(ageTimer);
    memberView.classList.add('hidden');
    ownerDashboard.classList.add('hidden');
    logoutBtn.classList.add('hidden');
    loginScreen.classList.remove('hidden');
  }

  window.TA_SHOW_LOGIN = showLogin;

  async function doLogin(credential) {
    setFieldError(credentialInput, loginError, '');
    setButtonLoading(loginSubmit, true, t('signInBtn'));
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: { credential },
      });
      credentialInput.value = '';
      if (res.role === 'owner') {
        showOwnerView();
      } else {
        showMemberPortal(res);
      }
    } catch (err) {
      setFieldError(credentialInput, loginError, err.message);
    } finally {
      setButtonLoading(loginSubmit, false);
    }
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = credentialInput.value;
    if (!val.trim()) return;
    await doLogin(val);
  });

  fetchBtn.addEventListener('click', async () => {
    const acc = getSelectedAccount();
    if (!acc) return;
    const targetAccId = acc.id;
    const prevCode = otpByAccount.get(targetAccId)?.code;
    setNotice(otpNotice, '', '');
    renderOtpBoxes(otpBoxes, null, true, prevCode?.length);
    copyBtn.classList.add('hidden');
    setButtonLoading(fetchBtn, true, t('fetchingCode'));
    try {
      const res = await api('/api/member/otp', {
        method: 'POST',
        body: { accountId: targetAccId },
      });
      otpByAccount.set(targetAccId, res);
      if (res.member && member) member = { ...member, ...res.member };
      acc.status = 'active';
      renderSwitcher();
      renderHeaderAndOtp();
      startCooldown(targetAccId, res.cooldownSeconds || 15);
    } catch (err) {
      if (selectedAccountId === targetAccId) {
        renderOtpBoxes(otpBoxes, otpByAccount.get(targetAccId)?.code ?? null, false);
      }
      if (err.status === 401) {
        showLogin();
        setFieldError(credentialInput, loginError, err.message);
        return;
      }
      if (err.data?.code === 'session_expired') {
        acc.status = 'expired';
        renderSwitcher();
      }
      setNotice(otpNotice, 'error', err.message);
      if (err.data?.retryAfterSeconds) startCooldown(targetAccId, err.data.retryAfterSeconds);
    } finally {
      setButtonLoading(fetchBtn, false);
      syncCooldownUi();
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
      await api('/api/auth/logout', { method: 'POST' });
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

    // Auto-login for shareable member links `#key=...` (never hits server logs)
    const hash = window.location.hash || '';
    const match = hash.match(/key=([^&]+)/i);
    let hashKey = '';
    if (match && match[1]) {
      hashKey = decodeURIComponent(match[1]).trim();
      credentialInput.value = hashKey;
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    try {
      const me = await api('/api/auth/me');
      if (me?.role === 'owner') {
        showOwnerView();
        return;
      }
      if (me?.role === 'member' && me.member) {
        showMemberPortal(me);
        return;
      }
    } catch {
      // not signed in
    }

    if (hashKey) await doLogin(hashKey);
  }

  init();
})();
