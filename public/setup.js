(function () {
  const { t } = window.TA_I18N;
  const { api, setNotice } = window.TA;
  const { initThemeToggle, setButtonLoading } = window.TA_UI;

  const notice = document.getElementById('setup-notice');
  const steps = [1, 2, 3].map((n) => document.getElementById(`step-${n}`));
  const inds = [1, 2, 3].map((n) => document.getElementById(`step-ind-${n}`));
  const stepDone = document.getElementById('step-done');

  const pwInput = document.getElementById('owner-password');
  const pwConfirm = document.getElementById('owner-password-confirm');
  const strengthFill = document.getElementById('strength-fill');
  const strengthLabel = document.getElementById('strength-label');

  const apiIdInput = document.getElementById('api-id');
  const apiHashInput = document.getElementById('api-hash');
  const labelInput = document.getElementById('account-label');

  const modeImportBtn = document.getElementById('mode-import-btn');
  const modeDirectBtn = document.getElementById('mode-direct-btn');
  const modeImportPanel = document.getElementById('mode-import-panel');
  const modeDirectPanel = document.getElementById('mode-direct-panel');

  const authStringInput = document.getElementById('auth-string');
  const importFinishBtn = document.getElementById('import-finish-btn');

  const directPhoneStep = document.getElementById('direct-phone-step');
  const directCodeStep = document.getElementById('direct-code-step');
  const direct2faStep = document.getElementById('direct-2fa-step');
  const phoneInput = document.getElementById('tg-phone');
  const codeInput = document.getElementById('tg-code');
  const twoFaInput = document.getElementById('tg-2fa');
  const sendCodeBtn = document.getElementById('send-code-btn');
  const verifyCodeBtn = document.getElementById('verify-code-btn');
  const verify2faBtn = document.getElementById('verify-2fa-btn');

  let loginFlowId = null;

  function goToStep(stepNum) {
    setNotice(notice, '', '');
    steps.forEach((el, idx) => el.classList.toggle('hidden', idx + 1 !== stepNum));
    inds.forEach((el, idx) => {
      el.classList.toggle('active', idx + 1 === stepNum);
      el.classList.toggle('done', idx + 1 < stepNum);
    });
  }

  function updateStrength() {
    const val = pwInput.value;
    if (!val) {
      strengthFill.style.width = '0%';
      strengthLabel.textContent = '';
      return;
    }
    let score = 0;
    if (val.length >= 10) score++;
    if (val.length >= 14) score++;
    if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score++;
    if (/\d/.test(val) || /[^A-Za-z0-9]/.test(val)) score++;

    if (score <= 1) {
      strengthFill.style.width = '30%';
      strengthFill.style.background = 'var(--status-danger)';
      strengthLabel.textContent = t('passwordWeak');
    } else if (score <= 2) {
      strengthFill.style.width = '65%';
      strengthFill.style.background = 'var(--status-warn)';
      strengthLabel.textContent = t('passwordFair');
    } else {
      strengthFill.style.width = '100%';
      strengthFill.style.background = 'var(--status-ok)';
      strengthLabel.textContent = t('passwordStrong');
    }
  }

  pwInput.addEventListener('input', updateStrength);

  document.getElementById('step1-next').addEventListener('click', () => {
    if (pwInput.value.length < 10) {
      setNotice(notice, 'error', t('passwordTooShort'));
      return;
    }
    if (pwInput.value !== pwConfirm.value) {
      setNotice(notice, 'error', t('passwordMismatch'));
      return;
    }
    goToStep(2);
  });

  document.getElementById('step2-back').addEventListener('click', () => goToStep(1));
  document.getElementById('step2-next').addEventListener('click', () => {
    const apiId = Number(apiIdInput.value.trim());
    const apiHash = apiHashInput.value.trim();
    if (!Number.isInteger(apiId) || apiId <= 0) {
      setNotice(notice, 'error', t('err_invalid_api_id'));
      return;
    }
    if (!/^[0-9a-fA-F]{32}$/.test(apiHash)) {
      setNotice(notice, 'error', t('err_invalid_api_hash'));
      return;
    }
    goToStep(3);
  });

  function setMode(mode) {
    setNotice(notice, '', '');
    const isImport = mode === 'import';
    modeImportBtn.classList.toggle('active', isImport);
    modeImportBtn.setAttribute('aria-selected', String(isImport));
    modeDirectBtn.classList.toggle('active', !isImport);
    modeDirectBtn.setAttribute('aria-selected', String(!isImport));
    modeImportPanel.classList.toggle('hidden', !isImport);
    modeDirectPanel.classList.toggle('hidden', isImport);
  }

  modeImportBtn.addEventListener('click', () => setMode('import'));
  modeDirectBtn.addEventListener('click', () => setMode('direct'));
  document.getElementById('step3-back-import').addEventListener('click', () => goToStep(2));
  document.getElementById('step3-back-direct').addEventListener('click', () => goToStep(2));

  function showDirectSubStep(which) {
    directPhoneStep.classList.toggle('hidden', which !== 'phone');
    directCodeStep.classList.toggle('hidden', which !== 'code');
    direct2faStep.classList.toggle('hidden', which !== '2fa');
  }

  function resetDirectFlow() {
    loginFlowId = null;
    codeInput.value = '';
    twoFaInput.value = '';
    showDirectSubStep('phone');
    setNotice(notice, '', '');
  }
  document.getElementById('direct-reset-btn').addEventListener('click', resetDirectFlow);
  document.getElementById('direct-2fa-reset-btn').addEventListener('click', resetDirectFlow);

  function finishSuccess() {
    setNotice(notice, '', '');
    steps.forEach((el) => el.classList.add('hidden'));
    inds.forEach((el) => {
      el.classList.remove('active');
      el.classList.add('done');
    });
    stepDone.classList.remove('hidden');
    setTimeout(() => {
      window.location.href = '/';
    }, 900);
  }

  importFinishBtn.addEventListener('click', async () => {
    const authString = authStringInput.value.trim();
    if (!authString) {
      setNotice(notice, 'error', t('err_invalid_auth_string'));
      return;
    }
    setButtonLoading(importFinishBtn, true, t('finish'));
    setNotice(notice, '', '');
    try {
      await api('/api/setup/complete-import', {
        method: 'POST',
        body: {
          ownerPassword: pwInput.value,
          apiId: Number(apiIdInput.value.trim()),
          apiHash: apiHashInput.value.trim(),
          label: labelInput.value.trim() || 'Primary Account',
          authString,
        },
      });
      finishSuccess();
    } catch (err) {
      setNotice(notice, 'error', err.message);
      setButtonLoading(importFinishBtn, false);
    }
  });

  let sendCodeInFlight = false;
  sendCodeBtn.addEventListener('click', async () => {
    if (sendCodeInFlight) return;
    const phone = phoneInput.value.trim();
    if (!/^\+?\d{7,16}$/.test(phone.replace(/[\s-]/g, ''))) {
      setNotice(notice, 'error', t('err_invalid_phone'));
      return;
    }
    sendCodeInFlight = true;
    setButtonLoading(sendCodeBtn, true, t('sendCode'));
    setNotice(notice, '', '');
    try {
      const res = await api('/api/setup/direct/send-code', {
        method: 'POST',
        body: {
          ownerPassword: pwInput.value,
          apiId: Number(apiIdInput.value.trim()),
          apiHash: apiHashInput.value.trim(),
          label: labelInput.value.trim() || 'Primary Account',
          phone,
        },
      });
      loginFlowId = res.flowId;
      showDirectSubStep('code');
      setNotice(notice, 'ok', t('codeSentSuccess'));
    } catch (err) {
      setNotice(notice, 'error', err.message);
    } finally {
      sendCodeInFlight = false;
      setButtonLoading(sendCodeBtn, false);
    }
  });

  verifyCodeBtn.addEventListener('click', async () => {
    const code = codeInput.value.trim().replace(/[\s-]+/g, '');
    if (!code) return;
    setButtonLoading(verifyCodeBtn, true, t('verifyCode'));
    setNotice(notice, '', '');
    try {
      const res = await api('/api/setup/direct/verify-code', {
        method: 'POST',
        body: { flowId: loginFlowId, code },
      });
      if (res.passwordRequired) {
        showDirectSubStep('2fa');
        return;
      }
      finishSuccess();
    } catch (err) {
      setNotice(notice, 'error', err.message);
    } finally {
      setButtonLoading(verifyCodeBtn, false);
    }
  });

  verify2faBtn.addEventListener('click', async () => {
    const password = twoFaInput.value;
    if (!password) return;
    setButtonLoading(verify2faBtn, true, t('submitTwoFa'));
    setNotice(notice, '', '');
    try {
      await api('/api/setup/direct/verify-2fa', {
        method: 'POST',
        body: { flowId: loginFlowId, password },
      });
      finishSuccess();
    } catch (err) {
      setNotice(notice, 'error', err.message);
    } finally {
      setButtonLoading(verify2faBtn, false);
    }
  });

  document.addEventListener('ta:langchange', updateStrength);
  initThemeToggle();
  window.TA_I18N.init();
})();
