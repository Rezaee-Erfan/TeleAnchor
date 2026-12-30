(function () {
  const { t } = window.TA_I18N;
  const { api, formatRelativeAge, formatTimestamp, formatCountdown, setNotice, escapeHtml } = window.TA;
  const {
    icon,
    setButtonLoading,
    openSheet,
    closeSheet,
    bindSheetBackdrops,
    confirmSheet,
    toast,
    renderOtpBoxes,
    copyWithMorph,
  } = window.TA_UI;

  const dashboard = document.getElementById('owner-dashboard');
  const dashNotice = document.getElementById('dash-notice');

  // Wire static SVG icons
  document.querySelectorAll('[id^="close-"]').forEach((btn) => {
    btn.innerHTML = icon('x', 'icon-sm');
  });
  const addAccountBtn = document.getElementById('open-add-account-btn');
  const newMemberBtn = document.getElementById('open-new-member-btn');
  const ownerCopyBtn = document.getElementById('owner-copy-otp-btn');
  const copyCreatedKeyBtn = document.getElementById('copy-created-key');
  const copyCreatedLinkBtn = document.getElementById('copy-created-link');

  function syncStaticLabels() {
    addAccountBtn.innerHTML = `${icon('plus', 'icon-sm')}<span>${t('addAccount')}</span>`;
    newMemberBtn.innerHTML = `${icon('plus', 'icon-sm')}<span>${t('newMember')}</span>`;
    ownerCopyBtn.innerHTML = `${icon('copy', 'icon-sm')}<span>${t('copyCode')}</span>`;
    copyCreatedKeyBtn.innerHTML = `${icon('copy', 'icon-sm')}<span>${t('copyKey')}</span>`;
    copyCreatedLinkBtn.innerHTML = `${icon('link', 'icon-sm')}<span>${t('copyLink')}</span>`;
  }

  let accounts = [];
  let members = [];
  let auditLogs = [];
  let encryptionKeySource = 'db';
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

  let relinkAccountId = null;
  let loginFlowId = null;
  let renameTargetId = null;
  let devicesTargetAccountId = null;
  let editMemberId = null;
  let lastCreatedKey = '';
  let lastCreatedLink = '';

  function getSelectedAccount() {
    return accounts.find((a) => a.id === selectedAccountId) || accounts[0] || null;
  }

  function showDashboard() {
    dashboard.classList.remove('hidden');
    loadOverview();
  }

  function showLogin() {
    clearInterval(cooldownTimer);
    clearInterval(ageTimer);
    if (typeof window.TA_SHOW_LOGIN === 'function') {
      window.TA_SHOW_LOGIN();
    }
  }

  // Tabs
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabSections = {
    otp: document.getElementById('tab-otp'),
    accounts: document.getElementById('tab-accounts'),
    team: document.getElementById('tab-team'),
    logs: document.getElementById('tab-logs'),
    settings: document.getElementById('tab-settings'),
  };

  function switchTab(name) {
    setNotice(dashNotice, '', '');
    tabBtns.forEach((b) => {
      const isActive = b.dataset.tab === name;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-selected', String(isActive));
    });
    for (const [k, el] of Object.entries(tabSections)) {
      el.classList.toggle('hidden', k !== name);
    }
    if (name === 'otp') renderOtpTab();
    if (name === 'accounts') renderAccountsList();
    if (name === 'team') loadMembers();
    if (name === 'logs') loadAudit();
    if (name === 'settings') renderEncryptionInfo();
  }

  tabBtns.forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // Progressive Account Switcher on OTP Tab
  function renderOtpSwitcher() {
    const el = document.getElementById('owner-account-switcher');
    if (accounts.length <= 1) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    el.classList.remove('hidden');
    el.innerHTML = accounts
      .map((a) => {
        const dot = a.sessionStatus === 'active' ? 'dot-ok' : a.sessionStatus === 'expired' ? 'dot-danger' : 'dot-warn';
        const active = a.id === selectedAccountId ? ' active' : '';
        return `<button type="button" class="account-pill${active}" data-switch-acc="${escapeHtml(a.id)}">
          <span class="status-dot ${dot}"></span>
          <span>${escapeHtml(a.label)}</span>
        </button>`;
      })
      .join('');
    el.querySelectorAll('[data-switch-acc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedAccountId = btn.dataset.switchAcc;
        renderOtpTab();
      });
    });
  }

  function renderOtpAge() {
    const ageEl = document.getElementById('owner-otp-age');
    const rem = getAccountCooldownRemaining(selectedAccountId);
    const current = otpByAccount.get(selectedAccountId);
    if (!current) {
      ageEl.textContent = rem > 0 ? t('cooldownLabel', { n: rem }) : '';
      return;
    }
    const age = Math.max(0, Math.floor(Date.now() / 1000) - current.receivedAt);
    const parts = [`${t('receivedLabel')}: ${formatRelativeAge(age)}`];
    if (current.cached) parts.push(t('cachedBadge'));
    if (rem > 0) parts.push(t('cooldownLabel', { n: rem }));
    ageEl.textContent = parts.join(' · ');
  }

  function formatWarmupRemaining(seconds) {
    const s = Math.max(0, Math.floor(seconds || 0));
    if (s >= 3600) return t('warmupHoursLeft', { n: Math.ceil(s / 3600) });
    return t('warmupMinutesLeft', { n: Math.max(1, Math.ceil(s / 60)) });
  }

  function renderOwnerWarmupBanner(acc) {
    const banner = document.getElementById('owner-warmup-banner');
    if (!acc || acc.warmupStatus === 'ready') {
      banner.className = 'warmup-banner hidden';
      banner.innerHTML = '';
      return;
    }
    if (acc.warmupStatus === 'warming') {
      const rem = formatWarmupRemaining(acc.warmupRemainingSeconds);
      banner.className = 'warmup-banner';
      banner.innerHTML = `${icon('clock', 'icon-sm')}<div><div class="warmup-title">${escapeHtml(t('warmupWarmingTitle'))} · ${escapeHtml(rem)}</div><div>${escapeHtml(t('warmupWarmingBody'))}</div></div>`;
      return;
    }
    banner.className = 'warmup-banner warmup-banner-subtle';
    banner.innerHTML = `${icon('clock', 'icon-sm')}<span>${escapeHtml(t('warmupVerifyingBody'))}</span>`;
  }

  function syncOwnerCooldownUi() {
    const wrap = document.getElementById('owner-otp-progress');
    const bar = document.getElementById('owner-otp-progress-bar');
    const fetchBtn = document.getElementById('owner-fetch-otp-btn');
    const acc = getSelectedAccount();
    if (!acc) {
      wrap.classList.add('hidden');
      fetchBtn.disabled = true;
      return;
    }
    const rem = getAccountCooldownRemaining(acc.id);
    if (rem <= 0) {
      wrap.classList.add('hidden');
      if (!fetchBtn.dataset.origHtml) fetchBtn.disabled = false;
      return;
    }
    const total = Math.max(1, cooldownTotalByAccount.get(acc.id) || 15);
    wrap.classList.remove('hidden');
    bar.style.width = `${Math.max(0, Math.min(100, (rem / total) * 100))}%`;
    fetchBtn.disabled = true;
  }

  function renderOtpTab() {
    renderOtpSwitcher();
    const acc = getSelectedAccount();
    const titleEl = document.getElementById('otp-account-title');
    const metaEl = document.getElementById('otp-account-meta');
    const chipEl = document.getElementById('otp-status-chip');
    const boxesEl = document.getElementById('owner-otp-boxes');
    const uniqueHint = document.getElementById('owner-unique-hint');

    if (!acc) {
      titleEl.textContent = t('noAccounts');
      metaEl.textContent = '';
      chipEl.className = 'chip chip-warn';
      chipEl.innerHTML = `<span class="status-dot dot-warn"></span><span>${escapeHtml(t('unlinked'))}</span>`;
      renderOwnerWarmupBanner(null);
      renderOtpBoxes(boxesEl, null, false);
      ownerCopyBtn.classList.add('hidden');
      uniqueHint.classList.add('hidden');
      syncOwnerCooldownUi();
      return;
    }

    titleEl.textContent = acc.label;
    metaEl.textContent = [acc.displayName, acc.maskedPhone].filter(Boolean).join(' · ');
    const ok = acc.sessionStatus === 'active';
    chipEl.className = `chip ${ok ? 'chip-ok' : 'chip-danger'}`;
    chipEl.innerHTML = `<span class="status-dot ${ok ? 'dot-ok' : 'dot-danger'}"></span><span>${escapeHtml(t(acc.sessionStatus))}</span>`;
    renderOwnerWarmupBanner(acc);

    const currentOtp = otpByAccount.get(acc.id);
    if (currentOtp) {
      renderOtpBoxes(boxesEl, currentOtp.code, false);
      ownerCopyBtn.classList.remove('hidden');
      uniqueHint.classList.remove('hidden');
    } else {
      renderOtpBoxes(boxesEl, null, false);
      ownerCopyBtn.classList.add('hidden');
      uniqueHint.classList.add('hidden');
    }
    syncOwnerCooldownUi();
    renderOtpAge();
  }

  function startOwnerCooldown(accountId, seconds) {
    if (!accountId || seconds <= 0) return;
    cooldownTotalByAccount.set(accountId, Math.max(1, seconds));
    cooldownUntilByAccount.set(accountId, Date.now() + seconds * 1000);
    syncOwnerCooldownUi();
    renderOtpAge();
    if (!cooldownTimer) {
      cooldownTimer = setInterval(() => {
        syncOwnerCooldownUi();
        renderOtpAge();
        if (!hasAnyActiveCooldown()) {
          clearInterval(cooldownTimer);
          cooldownTimer = null;
        }
      }, 1000);
    }
  }

  document.getElementById('owner-fetch-otp-btn').addEventListener('click', async (e) => {
    const acc = getSelectedAccount();
    if (!acc) return;
    const targetAccId = acc.id;
    const btn = e.currentTarget;
    const boxesEl = document.getElementById('owner-otp-boxes');
    const prevCode = otpByAccount.get(targetAccId)?.code;
    setNotice(dashNotice, '', '');
    renderOtpBoxes(boxesEl, null, true, prevCode?.length);
    ownerCopyBtn.classList.add('hidden');
    setButtonLoading(btn, true, t('fetchingCode'));
    try {
      const res = await api(`/api/owner/accounts/${encodeURIComponent(targetAccId)}/otp`, {
        method: 'POST',
      });
      otpByAccount.set(targetAccId, res);
      acc.sessionStatus = 'active';
      renderOtpTab();
      if (res.debug?.newerUnparsedMessageAt) {
        setNotice(
          dashNotice,
          'warn',
          t('newerUnparsedWarning', { t: formatTimestamp(res.debug.newerUnparsedMessageAt) })
        );
      }
      startOwnerCooldown(targetAccId, res.cooldownSeconds || 15);
    } catch (err) {
      if (selectedAccountId === targetAccId) {
        renderOtpBoxes(boxesEl, otpByAccount.get(targetAccId)?.code ?? null, false);
      }
      if (err.data?.code === 'session_expired') {
        acc.sessionStatus = 'expired';
        renderOtpTab();
      }
      setNotice(dashNotice, 'error', err.message);
      if (err.data?.retryAfterSeconds) startOwnerCooldown(targetAccId, err.data.retryAfterSeconds);
    } finally {
      setButtonLoading(btn, false);
      syncOwnerCooldownUi();
    }
  });

  ownerCopyBtn.addEventListener('click', () => {
    const current = otpByAccount.get(selectedAccountId);
    if (current?.code) copyWithMorph(current.code, ownerCopyBtn, t('copied'), t('copyCode'));
  });

  function populateAuditAccountFilter() {
    const sel = document.getElementById('audit-account-filter');
    const prev = sel.value || 'all';
    sel.innerHTML =
      `<option value="all">${escapeHtml(t('allAccounts'))}</option>` +
      accounts.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.label)}</option>`).join('');
    sel.value = accounts.some((a) => a.id === prev) ? prev : 'all';
  }

  async function loadOverview() {
    try {
      const data = await api('/api/owner/overview');
      accounts = data.accounts || [];
      encryptionKeySource = data.encryptionKeySource || 'db';
      if (!selectedAccountId || !accounts.some((a) => a.id === selectedAccountId)) {
        selectedAccountId = accounts[0]?.id ?? null;
      }
      populateAuditAccountFilter();
      renderOtpTab();
      renderAccountsList();
      renderEncryptionInfo();
      clearInterval(ageTimer);
      ageTimer = setInterval(renderOtpAge, 1000);
    } catch (err) {
      if (err.status === 401) showLogin();
      else setNotice(dashNotice, 'error', err.message);
    }
  }

  // Accounts Tab (native grouped ListRow)
  function renderAccountsList() {
    const el = document.getElementById('accounts-list');
    if (!accounts.length) {
      el.innerHTML = `<div class="list-empty">${escapeHtml(t('noAccounts'))}</div>`;
      return;
    }
    el.innerHTML = accounts
      .map((a) => {
        const dot = a.sessionStatus === 'active' ? 'dot-ok' : a.sessionStatus === 'expired' ? 'dot-danger' : 'dot-warn';
        const initials = (a.label || 'TG').slice(0, 2).toUpperCase();
        return `<div class="list-row list-row-wrap">
          <div class="list-leading list-leading-accent">${escapeHtml(initials)}</div>
          <div class="list-body">
            <div class="list-primary">
              <span class="status-dot ${dot}"></span>
              <span>${escapeHtml(a.label)}</span>
              ${
                a.warmupStatus === 'warming'
                  ? `<span class="chip chip-warn">${escapeHtml(t('warmupChipWarming', { t: formatWarmupRemaining(a.warmupRemainingSeconds) }))}</span>`
                  : a.warmupStatus === 'verifying'
                  ? `<span class="chip">${escapeHtml(t('warmupChipVerifying'))}</span>`
                  : ''
              }
              ${a.hasCustomApi ? `<span class="chip chip-accent">${escapeHtml(t('customApiBadge'))}</span>` : ''}
            </div>
            <div class="list-secondary">
              <span class="ltr">${escapeHtml(a.maskedPhone)}</span>
              <span>·</span>
              <span>${escapeHtml(a.displayName)}</span>
              <span>·</span>
              <span>${escapeHtml(a.lastPingAt ? formatTimestamp(a.lastPingAt) : t('never'))}</span>
            </div>
          </div>
          <div class="list-trailing">
            <button type="button" class="btn btn-secondary btn-icon" title="${escapeHtml(t('pingBtn'))}" data-ping-acc="${escapeHtml(a.id)}">${icon('activity', 'icon-sm')}</button>
            <button type="button" class="btn btn-secondary btn-icon" title="${escapeHtml(t('devicesBtn'))}" data-devices-acc="${escapeHtml(a.id)}">${icon('smartphone', 'icon-sm')}</button>
            <button type="button" class="btn btn-secondary btn-icon" title="${escapeHtml(t('relinkAccount'))}" data-relink-acc="${escapeHtml(a.id)}">${icon('refresh', 'icon-sm')}</button>
            <button type="button" class="btn btn-ghost btn-icon" title="${escapeHtml(t('renameAccount'))}" data-rename-acc="${escapeHtml(a.id)}">${icon('edit', 'icon-sm')}</button>
            <button type="button" class="btn btn-danger btn-icon" title="${escapeHtml(t('delete'))}" data-del-acc="${escapeHtml(a.id)}" data-label="${escapeHtml(a.label)}">${icon('trash', 'icon-sm')}</button>
          </div>
        </div>`;
      })
      .join('');

    el.querySelectorAll('[data-ping-acc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.pingAcc;
        setButtonLoading(btn, true);
        try {
          await api(`/api/owner/accounts/${encodeURIComponent(id)}/ping`, { method: 'POST' });
          toast(t('pingOk'));
          await loadOverview();
        } catch (err) {
          setNotice(dashNotice, 'error', err.message);
          await loadOverview();
        } finally {
          setButtonLoading(btn, false);
        }
      });
    });

    el.querySelectorAll('[data-devices-acc]').forEach((btn) => {
      btn.addEventListener('click', () => openDevicesSheet(btn.dataset.devicesAcc));
    });

    el.querySelectorAll('[data-relink-acc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const acc = accounts.find((a) => a.id === btn.dataset.relinkAcc);
        if (acc) openAccountSheet(acc);
      });
    });

    el.querySelectorAll('[data-rename-acc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const acc = accounts.find((a) => a.id === btn.dataset.renameAcc);
        if (!acc) return;
        renameTargetId = acc.id;
        document.getElementById('rename-input').value = acc.label;
        openSheet('rename-sheet');
      });
    });

    el.querySelectorAll('[data-del-acc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmSheet(t('confirmDeleteAccount', { name: btn.dataset.label }), {
          confirmLabel: t('delete'),
          cancelLabel: t('cancel'),
        });
        if (!ok) return;
        setButtonLoading(btn, true);
        try {
          await api(`/api/owner/accounts/${encodeURIComponent(btn.dataset.delAcc)}`, { method: 'DELETE' });
          toast(t('accountDeleted'));
          await loadOverview();
        } catch (err) {
          setNotice(dashNotice, 'error', err.message);
          setButtonLoading(btn, false);
        }
      });
    });
  }

  // Add / Re-link Account Sheet
  const acctModeImport = document.getElementById('acct-mode-import');
  const acctModeDirect = document.getElementById('acct-mode-direct');
  const acctImportPanel = document.getElementById('acct-import-panel');
  const acctDirectPanel = document.getElementById('acct-direct-panel');
  const acctSheetNotice = document.getElementById('account-sheet-notice');

  function setAcctMode(mode) {
    setNotice(acctSheetNotice, '', '');
    const isImp = mode === 'import';
    acctModeImport.classList.toggle('active', isImp);
    acctModeImport.setAttribute('aria-selected', String(isImp));
    acctModeDirect.classList.toggle('active', !isImp);
    acctModeDirect.setAttribute('aria-selected', String(!isImp));
    acctImportPanel.classList.toggle('hidden', !isImp);
    acctDirectPanel.classList.toggle('hidden', isImp);
  }

  function openAccountSheet(existingAccount) {
    relinkAccountId = existingAccount?.id ?? null;
    loginFlowId = null;
    document.getElementById('account-sheet-title').textContent = existingAccount
      ? `${t('relinkAccount')}: ${existingAccount.label}`
      : t('addAccount');
    document.getElementById('acct-label-input').value = existingAccount?.label ?? '';
    document.getElementById('acct-api-id').value = '';
    document.getElementById('acct-api-hash').value = '';
    document.getElementById('acct-auth-string').value = '';
    document.getElementById('acct-phone').value = '';
    document.getElementById('acct-code').value = '';
    document.getElementById('acct-2fa').value = '';
    document.getElementById('acct-phone-step').classList.remove('hidden');
    document.getElementById('acct-code-step').classList.add('hidden');
    document.getElementById('acct-2fa-step').classList.add('hidden');
    setAcctMode('import');
    openSheet('account-sheet');
  }

  addAccountBtn.addEventListener('click', () => openAccountSheet(null));
  document.getElementById('close-account-sheet').addEventListener('click', () => closeSheet('account-sheet'));
  acctModeImport.addEventListener('click', () => setAcctMode('import'));
  acctModeDirect.addEventListener('click', () => setAcctMode('direct'));

  function getOptionalCustomApi() {
    const rawId = document.getElementById('acct-api-id').value.trim();
    const rawHash = document.getElementById('acct-api-hash').value.trim();
    if (!rawId && !rawHash) return {};
    return { apiId: Number(rawId), apiHash: rawHash };
  }

  document.getElementById('acct-import-submit').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setNotice(acctSheetNotice, '', '');
    setButtonLoading(btn, true, t('save'));
    try {
      await api('/api/owner/accounts/import', {
        method: 'POST',
        body: {
          accountId: relinkAccountId || undefined,
          label: document.getElementById('acct-label-input').value.trim(),
          authString: document.getElementById('acct-auth-string').value.trim(),
          ...getOptionalCustomApi(),
        },
      });
      closeSheet('account-sheet');
      toast(relinkAccountId ? t('accountUpdated') : t('accountAdded'));
      await loadOverview();
    } catch (err) {
      setNotice(acctSheetNotice, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  let ownerSendCodeInFlight = false;
  document.getElementById('acct-send-code').addEventListener('click', async (e) => {
    if (ownerSendCodeInFlight) return;
    const btn = e.currentTarget;
    ownerSendCodeInFlight = true;
    setNotice(acctSheetNotice, '', '');
    setButtonLoading(btn, true, t('sendCode'));
    try {
      const res = await api('/api/owner/accounts/login/start', {
        method: 'POST',
        body: {
          accountId: relinkAccountId || undefined,
          label: document.getElementById('acct-label-input').value.trim(),
          phone: document.getElementById('acct-phone').value.trim(),
          ...getOptionalCustomApi(),
        },
      });
      loginFlowId = res.flowId;
      document.getElementById('acct-phone-step').classList.add('hidden');
      document.getElementById('acct-code-step').classList.remove('hidden');
      setNotice(acctSheetNotice, 'ok', t('codeSentSuccess'));
    } catch (err) {
      setNotice(acctSheetNotice, 'error', err.message);
    } finally {
      ownerSendCodeInFlight = false;
      setButtonLoading(btn, false);
    }
  });

  function resetDirectAccountSteps() {
    loginFlowId = null;
    setNotice(acctSheetNotice, '', '');
    document.getElementById('acct-code').value = '';
    document.getElementById('acct-2fa').value = '';
    document.getElementById('acct-phone-step').classList.remove('hidden');
    document.getElementById('acct-code-step').classList.add('hidden');
    document.getElementById('acct-2fa-step').classList.add('hidden');
  }
  document.getElementById('acct-code-back').addEventListener('click', resetDirectAccountSteps);
  document.getElementById('acct-2fa-back').addEventListener('click', resetDirectAccountSteps);

  document.getElementById('acct-verify-code').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const code = document.getElementById('acct-code').value.trim().replace(/[\s-]+/g, '');
    if (!code) return;
    setNotice(acctSheetNotice, '', '');
    setButtonLoading(btn, true, t('verifyCode'));
    try {
      const res = await api('/api/owner/accounts/login/verify', {
        method: 'POST',
        body: {
          flowId: loginFlowId,
          code,
        },
      });
      if (res.passwordRequired) {
        document.getElementById('acct-code-step').classList.add('hidden');
        document.getElementById('acct-2fa-step').classList.remove('hidden');
        return;
      }
      closeSheet('account-sheet');
      toast(relinkAccountId ? t('accountUpdated') : t('accountAdded'));
      await loadOverview();
    } catch (err) {
      setNotice(acctSheetNotice, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('acct-verify-2fa').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setNotice(acctSheetNotice, '', '');
    setButtonLoading(btn, true, t('submitTwoFa'));
    try {
      await api('/api/owner/accounts/login/verify', {
        method: 'POST',
        body: {
          flowId: loginFlowId,
          password: document.getElementById('acct-2fa').value,
        },
      });
      closeSheet('account-sheet');
      toast(relinkAccountId ? t('accountUpdated') : t('accountAdded'));
      await loadOverview();
    } catch (err) {
      setNotice(acctSheetNotice, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Rename Account Sheet
  document.getElementById('close-rename-sheet').addEventListener('click', () => closeSheet('rename-sheet'));
  document.getElementById('rename-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!renameTargetId) return;
    const btn = document.getElementById('rename-submit');
    setButtonLoading(btn, true, t('save'));
    try {
      await api(`/api/owner/accounts/${encodeURIComponent(renameTargetId)}`, {
        method: 'PATCH',
        body: { label: document.getElementById('rename-input').value.trim() },
      });
      closeSheet('rename-sheet');
      toast(t('accountUpdated'));
      await loadOverview();
    } catch (err) {
      setNotice(dashNotice, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Devices Kill-Switch Sheet
  async function loadDevices() {
    if (!devicesTargetAccountId) return;
    const listEl = document.getElementById('devices-list');
    const noticeEl = document.getElementById('devices-notice');
    setNotice(noticeEl, '', '');
    listEl.innerHTML = `<div class="list-empty">${escapeHtml(t('fetchingCode'))}...</div>`;
    try {
      const res = await api(`/api/owner/accounts/${encodeURIComponent(devicesTargetAccountId)}/sessions`);
      const sessions = res.sessions || [];
      if (sessions.length <= 1) {
        setNotice(noticeEl, 'info', t('noOtherDevices'));
      }
      listEl.innerHTML = sessions
        .map(
          (s) => `<div class="list-row">
            <div class="list-leading">${icon('smartphone', 'icon-sm')}</div>
            <div class="list-body">
              <div class="list-primary">
                <span>${escapeHtml(s.deviceModel)}</span>
                ${s.current ? `<span class="chip chip-accent">${escapeHtml(t('currentAnchor'))}</span>` : ''}
              </div>
              <div class="list-secondary">
                <span>${escapeHtml(s.platform)}</span>
                ${s.country ? `<span>· ${escapeHtml(s.country)}</span>` : ''}
                ${s.ip ? `<span>· <span class="mono ltr">${escapeHtml(s.ip)}</span></span>` : ''}
                <span>· ${escapeHtml(formatTimestamp(s.dateActive))}</span>
              </div>
            </div>
            <div class="list-trailing">
              ${
                s.current
                  ? ''
                  : `<button type="button" class="btn btn-danger btn-sm" data-kill-hash="${escapeHtml(s.hash)}" data-device="${escapeHtml(s.deviceModel)}">${escapeHtml(t('terminate'))}</button>`
              }
            </div>
          </div>`
        )
        .join('');

      listEl.querySelectorAll('[data-kill-hash]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const ok = await confirmSheet(t('confirmTerminateOne', { device: btn.dataset.device }), {
            confirmLabel: t('terminate'),
            cancelLabel: t('cancel'),
          });
          if (!ok) return;
          setButtonLoading(btn, true);
          try {
            await api(
              `/api/owner/accounts/${encodeURIComponent(devicesTargetAccountId)}/sessions/${encodeURIComponent(btn.dataset.killHash)}`,
              { method: 'DELETE' }
            );
            toast(t('terminatedSuccess'));
            await loadDevices();
          } catch (err) {
            setNotice(noticeEl, 'error', err.message);
            setButtonLoading(btn, false);
          }
        });
      });
      // Refresh accounts so backfilled Telegram session_created_at updates warm-up banners/chips immediately.
      loadOverview();
    } catch (err) {
      listEl.innerHTML = '';
      setNotice(noticeEl, 'error', err.message);
    }
  }

  function openDevicesSheet(accountId) {
    devicesTargetAccountId = accountId;
    const acc = accounts.find((a) => a.id === accountId);
    document.getElementById('devices-sheet-title').textContent = acc
      ? `${t('devicesTitle')} · ${acc.label}`
      : t('devicesTitle');
    openSheet('devices-sheet');
    loadDevices();
  }

  document.getElementById('close-devices-sheet').addEventListener('click', () => closeSheet('devices-sheet'));
  document.getElementById('kill-others-btn').addEventListener('click', async (e) => {
    if (!devicesTargetAccountId) return;
    const ok = await confirmSheet(t('confirmTerminateOthers'), {
      confirmLabel: t('terminateOthers'),
      cancelLabel: t('cancel'),
    });
    if (!ok) return;
    const btn = e.currentTarget;
    setButtonLoading(btn, true, t('terminateOthers'));
    try {
      await api(`/api/owner/accounts/${encodeURIComponent(devicesTargetAccountId)}/sessions`, {
        method: 'DELETE',
      });
      toast(t('terminatedOthersSuccess'));
      await loadDevices();
    } catch (err) {
      setNotice(document.getElementById('devices-notice'), 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Team Tab
  function renderMemberCheckboxes(containerId, selectedIds) {
    const el = document.getElementById(containerId);
    if (!accounts.length) {
      el.innerHTML = `<div class="list-empty">${escapeHtml(t('noAccounts'))}</div>`;
      return;
    }
    const selSet = new Set(selectedIds);
    el.innerHTML = accounts
      .map(
        (a) => `<label class="check-row">
          <input type="checkbox" value="${escapeHtml(a.id)}"${selSet.has(a.id) ? ' checked' : ''} />
          <span>${escapeHtml(a.label)}</span>
        </label>`
      )
      .join('');
  }

  function memberChip(m) {
    if (!m.isActive) return `<span class="chip chip-danger">${escapeHtml(t('revoked'))}</span>`;
    if (m.expiresAt && Date.parse(m.expiresAt) <= Date.now()) {
      return `<span class="chip chip-warn">${escapeHtml(t('expired'))}</span>`;
    }
    if (m.maxUses !== null && m.usedCount >= m.maxUses) {
      return `<span class="chip chip-warn">${escapeHtml(t('limitReached'))}</span>`;
    }
    return `<span class="chip chip-ok">${escapeHtml(t('active'))}</span>`;
  }

  function renderMembers() {
    const el = document.getElementById('members-list');
    if (!members.length) {
      el.innerHTML = `<div class="list-empty">${escapeHtml(t('noMembers'))}</div>`;
      return;
    }
    const accLabelMap = new Map(accounts.map((a) => [a.id, a.label]));
    el.innerHTML = members
      .map((m) => {
        const uses = m.maxUses !== null ? `${m.usedCount}/${m.maxUses}` : `${m.usedCount}`;
        const accNames = (m.accountIds || []).map((id) => accLabelMap.get(id)).filter(Boolean);
        return `<div class="list-row list-row-wrap">
          <div class="list-leading">${icon('key', 'icon-sm')}</div>
          <div class="list-body">
            <div class="list-primary">
              <span>${escapeHtml(m.name)}</span>
              ${memberChip(m)}
            </div>
            <div class="list-secondary">
              <span class="mono ltr">${escapeHtml(m.keyPrefix)}</span>
              <span>·</span>
              <span>${escapeHtml(t('usesLabel'))}: ${escapeHtml(uses)}</span>
              ${m.expiresAt ? `<span>· ${escapeHtml(formatCountdown(m.expiresAt))}</span>` : ''}
            </div>
            ${
              accNames.length
                ? `<div class="list-secondary" style="margin-top:4px;">${accNames.map((n) => `<span class="chip">${escapeHtml(n)}</span>`).join('')}</div>`
                : ''
            }
          </div>
          <div class="list-trailing">
            ${
              accounts.length > 1
                ? `<button type="button" class="btn btn-secondary btn-icon" title="${escapeHtml(t('editAccounts'))}" data-edit-member="${escapeHtml(m.id)}">${icon('users', 'icon-sm')}</button>`
                : ''
            }
            <button type="button" class="btn btn-secondary btn-sm" data-toggle-member="${escapeHtml(m.id)}" data-active="${m.isActive ? '1' : '0'}">${escapeHtml(t(m.isActive ? 'revoke' : 'activate'))}</button>
            <button type="button" class="btn btn-danger btn-icon" title="${escapeHtml(t('delete'))}" data-del-member="${escapeHtml(m.id)}" data-name="${escapeHtml(m.name)}">${icon('trash', 'icon-sm')}</button>
          </div>
        </div>`;
      })
      .join('');

    el.querySelectorAll('[data-edit-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = members.find((x) => x.id === btn.dataset.editMember);
        if (!m) return;
        editMemberId = m.id;
        document.getElementById('edit-member-title').textContent = `${t('editAccounts')} · ${m.name}`;
        setNotice(document.getElementById('edit-member-notice'), '', '');
        renderMemberCheckboxes('edit-member-accounts', m.accountIds || []);
        openSheet('edit-member-sheet');
      });
    });

    el.querySelectorAll('[data-toggle-member]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const active = btn.dataset.active === '1';
        setButtonLoading(btn, true);
        try {
          await api(`/api/owner/members/${encodeURIComponent(btn.dataset.toggleMember)}`, {
            method: 'PATCH',
            body: { isActive: !active },
          });
          await loadMembers();
        } catch (err) {
          setNotice(dashNotice, 'error', err.message);
          setButtonLoading(btn, false);
        }
      });
    });

    el.querySelectorAll('[data-del-member]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmSheet(t('confirmDeleteMember', { name: btn.dataset.name }), {
          confirmLabel: t('delete'),
          cancelLabel: t('cancel'),
        });
        if (!ok) return;
        setButtonLoading(btn, true);
        try {
          await api(`/api/owner/members/${encodeURIComponent(btn.dataset.delMember)}`, { method: 'DELETE' });
          await loadMembers();
        } catch (err) {
          setNotice(dashNotice, 'error', err.message);
          setButtonLoading(btn, false);
        }
      });
    });
  }

  async function loadMembers() {
    try {
      const res = await api('/api/owner/members');
      members = res.members || [];
      renderMembers();
    } catch (err) {
      setNotice(dashNotice, 'error', err.message);
    }
  }

  newMemberBtn.addEventListener('click', () => {
    setNotice(document.getElementById('member-sheet-notice'), '', '');
    document.getElementById('create-member-form').reset();
    document.getElementById('custom-expiry-wrap').classList.add('hidden');
    document.getElementById('create-member-form').classList.remove('hidden');
    document.getElementById('key-created-view').classList.add('hidden');
    renderMemberCheckboxes('new-member-accounts', accounts.map((a) => a.id));
    openSheet('member-sheet');
  });

  document.getElementById('close-member-sheet').addEventListener('click', () => closeSheet('member-sheet'));
  document.getElementById('done-created-key').addEventListener('click', () => closeSheet('member-sheet'));
  document.getElementById('new-member-expiry').addEventListener('change', (e) => {
    document.getElementById('custom-expiry-wrap').classList.toggle('hidden', e.target.value !== 'custom');
  });

  document.getElementById('create-member-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const noticeEl = document.getElementById('member-sheet-notice');
    setNotice(noticeEl, '', '');
    const name = document.getElementById('new-member-name').value.trim();
    const maxRaw = document.getElementById('new-member-max').value.trim();
    const expPreset = document.getElementById('new-member-expiry').value;
    const accountIds = Array.from(document.querySelectorAll('#new-member-accounts input:checked')).map((el) => el.value);

    if (accountIds.length === 0) {
      setNotice(noticeEl, 'error', t('err_accounts_required'));
      return;
    }

    let expiresAt = null;
    const now = Date.now();
    if (expPreset === '1h') expiresAt = new Date(now + 3600 * 1000).toISOString();
    else if (expPreset === '24h') expiresAt = new Date(now + 86400 * 1000).toISOString();
    else if (expPreset === '7d') expiresAt = new Date(now + 7 * 86400 * 1000).toISOString();
    else if (expPreset === '30d') expiresAt = new Date(now + 30 * 86400 * 1000).toISOString();
    else if (expPreset === 'custom') {
      const val = document.getElementById('custom-expiry-input').value;
      if (val) expiresAt = new Date(val).toISOString();
    }

    const btn = document.getElementById('create-member-submit');
    setButtonLoading(btn, true, t('createKey'));
    try {
      const res = await api('/api/owner/members', {
        method: 'POST',
        body: { name, accountIds, expiresAt, maxUses: maxRaw ? Number(maxRaw) : null },
      });
      lastCreatedKey = res.accessKey;
      lastCreatedLink = res.shareUrl;
      document.getElementById('created-key-text').textContent = lastCreatedKey;
      document.getElementById('created-link-text').textContent = lastCreatedLink;
      document.getElementById('create-member-form').classList.add('hidden');
      document.getElementById('key-created-view').classList.remove('hidden');
      await loadMembers();
    } catch (err) {
      setNotice(noticeEl, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  copyCreatedKeyBtn.addEventListener('click', () => copyWithMorph(lastCreatedKey, copyCreatedKeyBtn, t('copied'), t('copyKey')));
  copyCreatedLinkBtn.addEventListener('click', () => copyWithMorph(lastCreatedLink, copyCreatedLinkBtn, t('copied'), t('copyLink')));

  // Edit Member Accounts Sheet
  document.getElementById('close-edit-member-sheet').addEventListener('click', () => closeSheet('edit-member-sheet'));
  document.getElementById('edit-member-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!editMemberId) return;
    const noticeEl = document.getElementById('edit-member-notice');
    const accountIds = Array.from(document.querySelectorAll('#edit-member-accounts input:checked')).map((el) => el.value);
    if (accountIds.length === 0) {
      setNotice(noticeEl, 'error', t('err_accounts_required'));
      return;
    }
    const btn = document.getElementById('edit-member-submit');
    setButtonLoading(btn, true, t('save'));
    try {
      await api(`/api/owner/members/${encodeURIComponent(editMemberId)}`, {
        method: 'PATCH',
        body: { accountIds },
      });
      closeSheet('edit-member-sheet');
      await loadMembers();
    } catch (err) {
      setNotice(noticeEl, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Logs Tab
  function renderAudit() {
    const el = document.getElementById('audit-list');
    if (!auditLogs.length) {
      el.innerHTML = `<div class="list-empty">${escapeHtml(t('noLogs'))}</div>`;
      return;
    }
    el.innerHTML = auditLogs
      .map(
        (log) => `<div class="list-row">
          <div class="list-leading">
            <span class="status-dot ${log.status === 'success' ? 'dot-ok' : 'dot-danger'}"></span>
          </div>
          <div class="list-body">
            <div class="list-primary">
              <span class="mono" style="font-size:12.5px;">${escapeHtml(log.action)}</span>
              <strong>${escapeHtml(log.actor_name || log.actor_type)}</strong>
              ${log.account_label ? `<span class="chip chip-accent">${escapeHtml(log.account_label)}</span>` : ''}
            </div>
            <div class="list-secondary">
              ${log.details ? `<span>${escapeHtml(log.details)}</span>` : ''}
              ${log.ip_address ? `<span>· <span class="mono ltr">${escapeHtml(log.ip_address)}</span></span>` : ''}
              <span>· ${escapeHtml(formatTimestamp(log.created_at))}</span>
            </div>
          </div>
        </div>`
      )
      .join('');
  }

  async function loadAudit() {
    const qs = new URLSearchParams({
      action: document.getElementById('audit-action-filter').value,
      actorType: document.getElementById('audit-actor-filter').value,
      accountId: document.getElementById('audit-account-filter').value,
      limit: '100',
    }).toString();
    try {
      const res = await api(`/api/owner/audit?${qs}`);
      auditLogs = res.logs || [];
      renderAudit();
    } catch (err) {
      setNotice(dashNotice, 'error', err.message);
    }
  }

  document.getElementById('audit-account-filter').addEventListener('change', loadAudit);
  document.getElementById('audit-action-filter').addEventListener('change', loadAudit);
  document.getElementById('audit-actor-filter').addEventListener('change', loadAudit);
  document.getElementById('refresh-audit-btn').addEventListener('click', loadAudit);

  // Settings Tab
  function renderEncryptionInfo() {
    const isEnv = encryptionKeySource === 'env';
    document.getElementById('settings-encryption-info').innerHTML = `
      <div class="notice ${isEnv ? 'notice-ok' : 'notice-warn'}" style="margin-bottom:0;">
        <strong>${escapeHtml(t(isEnv ? 'securitySourceEnv' : 'securitySourceDb'))}</strong>
        <div style="margin-top:2px;">${escapeHtml(t(isEnv ? 'securitySourceEnvHint' : 'securitySourceDbHint'))}</div>
      </div>`;
  }

  document.getElementById('change-pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const noticeEl = document.getElementById('pw-notice');
    const btn = document.getElementById('change-pw-btn');
    setNotice(noticeEl, '', '');
    setButtonLoading(btn, true, t('updatePassword'));
    try {
      await api('/api/owner/settings/password', {
        method: 'POST',
        body: {
          currentPassword: document.getElementById('cur-pw').value,
          newPassword: document.getElementById('new-pw').value,
        },
      });
      e.target.reset();
      setNotice(noticeEl, 'ok', t('passwordUpdated'));
    } catch (err) {
      setNotice(noticeEl, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('update-api-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const noticeEl = document.getElementById('api-notice');
    const btn = document.getElementById('update-api-btn');
    setNotice(noticeEl, '', '');
    setButtonLoading(btn, true, t('updateApiBtn'));
    try {
      await api('/api/owner/settings/api', {
        method: 'POST',
        body: {
          apiId: Number(document.getElementById('upd-api-id').value.trim()),
          apiHash: document.getElementById('upd-api-hash').value.trim(),
        },
      });
      e.target.reset();
      setNotice(noticeEl, 'ok', t('apiUpdated'));
    } catch (err) {
      setNotice(noticeEl, 'error', err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  });

  let booted = false;

  document.addEventListener('ta:langchange', () => {
    if (!booted) return;
    syncStaticLabels();
    populateAuditAccountFilter();
    renderOtpTab();
    renderAccountsList();
    renderMembers();
    renderAudit();
    renderEncryptionInfo();
  });

  window.TA_OWNER_BOOT = function () {
    if (!booted) {
      booted = true;
      bindSheetBackdrops();
    }
    syncStaticLabels();
    showDashboard();
  };
})();
