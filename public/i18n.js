(function () {
  const TRANSLATIONS = {
    en: {
      appName: 'TeleAnchor',
      footerNote: 'OTP-only relay · 777000 only',
      logout: 'Sign out',
      copy: 'Copy',
      copied: 'Copied',
      cancel: 'Cancel',
      save: 'Save',
      close: 'Close',
      delete: 'Delete',
      back: 'Back',
      next: 'Continue',
      finish: 'Finish Setup',
      never: 'Never',
      unlimited: 'Unlimited',
      active: 'Active',
      expired: 'Expired',
      unlinked: 'Unlinked',
      revoked: 'Revoked',
      limitReached: 'Limit reached',
      unknown: 'Unknown',
      justNow: 'Just now',
      secondsAgo: '{n}s ago',
      minutesAgo: '{n}m ago',
      hoursAgo: '{n}h ago',
      daysAgo: '{n}d ago',
      inSeconds: 'in {n}s',
      inMinutes: 'in {n}m',
      inHours: 'in {n}h',
      inDays: 'in {n}d',

      // Setup Wizard
      setupTitle: 'Setup',
      step1Label: 'Password',
      step2Label: 'API Keys',
      step3Label: 'Account',
      ownerPassword: 'Owner password',
      ownerPasswordPlaceholder: 'Min 10 characters',
      confirmPassword: 'Confirm password',
      confirmPasswordPlaceholder: 'Repeat password',
      passwordWeak: 'Weak',
      passwordFair: 'Fair',
      passwordStrong: 'Strong',
      passwordMismatch: 'Passwords do not match',
      passwordTooShort: 'At least 10 characters',
      apiGuideSummary: 'How to get API ID & API Hash',
      apiGuideOpenLink: 'Open my.telegram.org',
      apiGuideStep1: 'Open the link above and enter your Telegram phone number (with country code, e.g. +1 or +98).',
      apiGuideStep2: 'Check your Telegram app and type the login code Telegram sends you.',
      apiGuideStep3: 'Tap "API development tools".',
      apiGuideStep4: 'If you see a "Create new application" form, fill it like this:',
      apiGuideAppTitle: 'App title: MyAnchor (any name works)',
      apiGuideShortName: 'Short name: myanchor (letters/numbers, no spaces)',
      apiGuideUrl: 'URL: leave empty',
      apiGuidePlatform: 'Platform: Other (or Desktop)',
      apiGuideStep5: 'Tap "Create application" at the bottom.',
      apiGuideStep6: 'Copy App api_id (numbers) and App api_hash (32 characters) into the boxes below.',
      codeForwardHint: 'Type the code directly — forwarding it into Telegram Saved Messages invalidates it.',
      apiId: 'API ID',
      apiIdPlaceholder: '12345678',
      apiHash: 'API Hash',
      apiHashPlaceholder: '32 hex chars',
      accountLabelField: 'Account label',
      accountLabelPlaceholder: 'Primary Account',
      modeImport: 'Session string',
      modeDirect: 'Phone login',
      importHint: 'Local helper: node scripts/generate-session.ts',
      authStringLabel: 'Auth string',
      authStringPlaceholder: 'Paste auth string',
      phoneLabel: 'Phone number',
      phonePlaceholder: '+14155552671',
      sendCode: 'Send code',
      codeLabel: 'Telegram code',
      codePlaceholder: '12345',
      verifyCode: 'Verify & link',
      twoFaLabel: '2FA password',
      twoFaPlaceholder: 'Cloud password',
      submitTwoFa: 'Verify 2FA',
      codeSentSuccess: 'Code sent',
      setupSuccessTitle: 'Ready',
      setupSuccessDesc: 'Setup is now locked.',

      // Member Portal
      portalTitle: 'Login Code',
      accessKeyLabel: 'Access key',
      accessKeyPlaceholder: 'OTP-XXXX-XXXX-XXXX',
      signInBtn: 'Sign in',
      getCodeBtn: 'Get code',
      fetchingCode: 'Fetching',
      copyCode: 'Copy',
      receivedLabel: 'Received',
      cachedBadge: 'Cached',
      cooldownLabel: 'Refresh in {n}s',
      usesRemaining: '{r}/{m} left',
      expiresLabel: 'Expires',
      noAccountsAssigned: 'No accounts assigned',
      accountExpiredNote: 'Session expired. Contact owner.',

      // Owner Login & Tabs
      ownerLoginTitle: 'Owner Sign In',
      tabOtp: 'OTP',
      tabAccounts: 'Accounts',
      tabTeam: 'Team',
      tabLogs: 'Logs',
      tabSettings: 'Settings',

      // Accounts
      addAccount: 'Add account',
      relinkAccount: 'Re-link',
      renameAccount: 'Rename',
      devicesBtn: 'Devices',
      pingBtn: 'Ping',
      customApiToggle: 'Custom API keys (optional)',
      noAccounts: 'No Telegram accounts linked.',
      confirmDeleteAccount: 'Delete account "{name}"?',
      accountAdded: 'Account linked',
      accountUpdated: 'Account updated',
      accountDeleted: 'Account deleted',
      pingOk: 'Session active',
      customApiBadge: 'Custom API',

      // Team
      newMember: 'New key',
      memberName: 'Label',
      memberNamePlaceholder: 'Support Agent',
      assignAccounts: 'Accounts',
      expiryLabel: 'Expiration',
      expiryNever: 'Never',
      expiry1h: '1 hour',
      expiry24h: '24 hours',
      expiry7d: '7 days',
      expiry30d: '30 days',
      expiryCustom: 'Custom date',
      maxUsesLabel: 'Max requests',
      maxUsesPlaceholder: 'Unlimited',
      createKey: 'Create key',
      keyCreatedTitle: 'Key created',
      keyCreatedWarn: 'Shown once. Save it now.',
      shareLinkLabel: 'Share link',
      copyKey: 'Copy key',
      copyLink: 'Copy link',
      editAccounts: 'Accounts',
      revoke: 'Revoke',
      activate: 'Activate',
      noMembers: 'No team keys yet.',
      confirmDeleteMember: 'Delete member "{name}"?',
      usesLabel: 'Uses',
      lastUsedLabel: 'Last used',
      accountsCount: '{n} account(s)',

      // Active Devices Sheet
      devicesTitle: 'Active sessions',
      terminateOthers: 'Log out all others',
      confirmTerminateOthers: 'Terminate all sessions except this anchor?',
      confirmTerminateOne: 'Terminate "{device}"?',
      currentAnchor: 'Anchor',
      terminate: 'Remove',
      lastActive: 'Active',
      noOtherDevices: 'Only anchor session active.',
      terminatedSuccess: 'Session removed',
      terminatedOthersSuccess: 'All other sessions removed',

      // Audit Logs
      filterAction: 'Action',
      filterActor: 'Actor',
      filterAccount: 'Account',
      allActions: 'All',
      allActors: 'All',
      allAccounts: 'All',
      noLogs: 'No events yet.',
      refresh: 'Refresh',

      // Settings
      securitySourceEnv: 'MASTER_SECRET active',
      securitySourceDb: 'Auto-generated D1 key',
      securitySourceEnvHint: 'Keys encrypted via Worker secret.',
      securitySourceDbHint: 'Set MASTER_SECRET to keep key outside D1.',
      changePasswordTitle: 'Owner password',
      currentPassword: 'Current password',
      newPassword: 'New password',
      updatePassword: 'Update password',
      passwordUpdated: 'Password updated',
      updateApiTitle: 'Global API keys',
      updateApiBtn: 'Save API keys',
      apiUpdated: 'API keys updated',
      encryptionStatusTitle: 'Encryption',

      // Errors
      err_generic: 'Request failed',
      err_invalid_credentials: 'Invalid credentials',
      err_invalid_password: 'Wrong current password',
      err_password_too_short: 'Min 10 characters',
      err_invalid_api_id: 'Invalid API ID',
      err_invalid_api_hash: 'Invalid API Hash',
      err_invalid_phone: 'Invalid phone number',
      err_invalid_code: 'Invalid code',
      err_code_expired: 'Code expired',
      err_password_needed: '2FA password required',
      err_invalid_2fa_password: 'Wrong 2FA password',
      err_session_expired: 'Session expired. Re-link account.',
      err_session_unlinked: 'No session linked',
      err_invalid_auth_string: 'Invalid auth string',
      err_flood_wait: 'Telegram wait: {n}s',
      err_rate_limited: 'Wait {n}s',
      err_setup_locked: 'Setup is locked',
      err_temp_state_missing: 'Login expired. Send a new code.',
      err_member_revoked: 'Access key revoked',
      err_member_expired: 'Access key expired',
      err_member_limit_reached: 'Quota reached',
      newerUnparsedWarning: 'A newer message exists in 777000 ({t}) that did not match known OTP formats.',
      err_no_otp_found: 'No login code found',
      err_cannot_kill_current: 'Cannot remove anchor session',
      err_unauthorized: 'Sign in required',
      err_accounts_required: 'Select at least one account',
      err_account_not_found: 'Account not found',
      err_account_forbidden: 'Account access denied',
      err_no_accounts_assigned: 'No accounts assigned',
    },

    fa: {
      appName: 'تل‌انکر',
      footerNote: 'رله کد ورود · فقط 777000',
      logout: 'خروج',
      copy: 'کپی',
      copied: 'کپی شد',
      cancel: 'انصراف',
      save: 'ذخیره',
      close: 'بستن',
      delete: 'حذف',
      back: 'بازگشت',
      next: 'ادامه',
      finish: 'اتمام راه‌اندازی',
      never: 'هرگز',
      unlimited: 'نامحدود',
      active: 'فعال',
      expired: 'منقضی',
      unlinked: 'متصل نشده',
      revoked: 'لغو شده',
      limitReached: 'تکمیل سقف',
      unknown: 'نامشخص',
      justNow: 'همین الان',
      secondsAgo: '{n} ثانیه پیش',
      minutesAgo: '{n} دقیقه پیش',
      hoursAgo: '{n} ساعت پیش',
      daysAgo: '{n} روز پیش',
      inSeconds: '{n} ثانیه دیگر',
      inMinutes: '{n} دقیقه دیگر',
      inHours: '{n} ساعت دیگر',
      inDays: '{n} روز دیگر',

      // Setup Wizard
      setupTitle: 'راه‌اندازی',
      step1Label: 'رمز',
      step2Label: 'کلید API',
      step3Label: 'حساب',
      ownerPassword: 'رمز مالک',
      ownerPasswordPlaceholder: 'حداقل ۱۰ کاراکتر',
      confirmPassword: 'تکرار رمز',
      confirmPasswordPlaceholder: 'تکرار رمز عبور',
      passwordWeak: 'ضعیف',
      passwordFair: 'متوسط',
      passwordStrong: 'قوی',
      passwordMismatch: 'رمزها یکسان نیستند',
      passwordTooShort: 'حداقل ۱۰ کاراکتر',
      apiGuideSummary: 'راهنمای دریافت API ID و API Hash',
      apiGuideOpenLink: 'باز کردن my.telegram.org',
      apiGuideStep1: 'لینک بالا را باز کنید و شماره تلگرام خود را با کد کشور وارد کنید (مثلاً +98912...).',
      apiGuideStep2: 'وارد اپلیکیشن تلگرام شوید و کد تایید ارسال‌شده را در سایت وارد کنید.',
      apiGuideStep3: 'روی گزینه «API development tools» بزنید.',
      apiGuideStep4: 'اگر فرم ساخت اپلیکیشن («Create new application») باز شد، به این شکل پر کنید:',
      apiGuideAppTitle: 'App title: MyAnchor (یک نام دلخواه)',
      apiGuideShortName: 'Short name: myanchor (حروف انگلیسی بدون فاصله)',
      apiGuideUrl: 'URL: خالی بگذارید',
      apiGuidePlatform: 'Platform: گزینه Other (یا Desktop)',
      apiGuideStep5: 'روی دکمه «Create application» در پایین صفحه بزنید.',
      apiGuideStep6: 'مقدار عددی App api_id و رشته ۳۲ کاراکتری App api_hash را در کادرهای زیر کپی کنید.',
      codeForwardHint: 'کد را مستقیماً تایپ کنید — فوروارد کردن آن به Saved Messages باعث باطل شدن کد می‌شود.',
      apiId: 'API ID',
      apiIdPlaceholder: '12345678',
      apiHash: 'API Hash',
      apiHashPlaceholder: '۳۲ کاراکتر هگز',
      accountLabelField: 'نام حساب',
      accountLabelPlaceholder: 'حساب اصلی',
      modeImport: 'رشته سشن',
      modeDirect: 'ورود با شماره',
      importHint: 'اسکریپت محلی: node scripts/generate-session.ts',
      authStringLabel: 'رشته سشن',
      authStringPlaceholder: 'رشته سشن را وارد کنید',
      phoneLabel: 'شماره تلفن',
      phonePlaceholder: '+989121234567',
      sendCode: 'ارسال کد',
      codeLabel: 'کد تایید',
      codePlaceholder: '12345',
      verifyCode: 'تایید و اتصال',
      twoFaLabel: 'رمز دومرحله‌ای',
      twoFaPlaceholder: 'رمز ابری تلگرام',
      submitTwoFa: 'تایید 2FA',
      codeSentSuccess: 'کد ارسال شد',
      setupSuccessTitle: 'آماده است',
      setupSuccessDesc: 'راه‌اندازی قفل شد.',

      // Member Portal
      portalTitle: 'کد ورود',
      accessKeyLabel: 'کلید دسترسی',
      accessKeyPlaceholder: 'OTP-XXXX-XXXX-XXXX',
      signInBtn: 'ورود',
      getCodeBtn: 'دریافت کد',
      fetchingCode: 'دریافت',
      copyCode: 'کپی',
      receivedLabel: 'دریافت',
      cachedBadge: 'کش‌شده',
      cooldownLabel: 'درخواست بعدی: {n} ثانیه',
      usesRemaining: '{r} از {m} مانده',
      expiresLabel: 'انقضا',
      noAccountsAssigned: 'حسابی تخصیص داده نشده',
      accountExpiredNote: 'نشست منقضی شده. به مالک اطلاع دهید.',

      // Owner Login & Tabs
      ownerLoginTitle: 'ورود مالک',
      tabOtp: 'کد ورود',
      tabAccounts: 'حساب‌ها',
      tabTeam: 'تیم',
      tabLogs: 'گزارش',
      tabSettings: 'تنظیمات',

      // Accounts
      addAccount: 'افزودن حساب',
      relinkAccount: 'اتصال مجدد',
      renameAccount: 'تغییر نام',
      devicesBtn: 'دستگاه‌ها',
      pingBtn: 'بررسی',
      customApiToggle: 'کلید API اختصاصی (اختیاری)',
      noAccounts: 'هیچ حسابی متصل نیست.',
      confirmDeleteAccount: 'حساب «{name}» حذف شود؟',
      accountAdded: 'حساب متصل شد',
      accountUpdated: 'حساب بروزرسانی شد',
      accountDeleted: 'حساب حذف شد',
      pingOk: 'نشست فعال است',
      customApiBadge: 'API اختصاصی',

      // Team
      newMember: 'کلید جدید',
      memberName: 'نام عضو',
      memberNamePlaceholder: 'پشتیبانی',
      assignAccounts: 'حساب‌های مجاز',
      expiryLabel: 'انقضا',
      expiryNever: 'هرگز',
      expiry1h: '۱ ساعت',
      expiry24h: '۲۴ ساعت',
      expiry7d: '۷ روز',
      expiry30d: '۳۰ روز',
      expiryCustom: 'تاریخ دلخواه',
      maxUsesLabel: 'سقف درخواست',
      maxUsesPlaceholder: 'نامحدود',
      createKey: 'ساخت کلید',
      keyCreatedTitle: 'کلید ساخته شد',
      keyCreatedWarn: 'فقط یک‌بار نمایش داده می‌شود.',
      shareLinkLabel: 'لینک ورود',
      copyKey: 'کپی کلید',
      copyLink: 'کپی لینک',
      editAccounts: 'حساب‌ها',
      revoke: 'لغو',
      activate: 'فعال',
      noMembers: 'هنوز کلیدی ساخته نشده.',
      confirmDeleteMember: 'عضو «{name}» حذف شود؟',
      usesLabel: 'استفاده',
      lastUsedLabel: 'آخرین استفاده',
      accountsCount: '{n} حساب',

      // Active Devices Sheet
      devicesTitle: 'نشست‌های فعال',
      terminateOthers: 'خروج از بقیه دستگاه‌ها',
      confirmTerminateOthers: 'همه نشست‌ها به‌جز تل‌انکر قطع شوند؟',
      confirmTerminateOne: 'نشست «{device}» قطع شود؟',
      currentAnchor: 'مرجع',
      terminate: 'حذف',
      lastActive: 'فعال',
      noOtherDevices: 'فقط نشست مرجع فعال است.',
      terminatedSuccess: 'نشست قطع شد',
      terminatedOthersSuccess: 'سایر نشست‌ها قطع شدند',

      // Audit Logs
      filterAction: 'عملیات',
      filterActor: 'کاربر',
      filterAccount: 'حساب',
      allActions: 'همه',
      allActors: 'همه',
      allAccounts: 'همه',
      noLogs: 'رویدادی ثبت نشده.',
      refresh: 'تازه‌سازی',

      // Settings
      securitySourceEnv: 'MASTER_SECRET فعال',
      securitySourceDb: 'کلید خودکار D1',
      securitySourceEnvHint: 'رمزنگاری با متغیر محیطی کلودفلر.',
      securitySourceDbHint: 'برای امنیت بیشتر MASTER_SECRET تنظیم کنید.',
      changePasswordTitle: 'رمز مالک',
      currentPassword: 'رمز فعلی',
      newPassword: 'رمز جدید',
      updatePassword: 'تغییر رمز',
      passwordUpdated: 'رمز تغییر کرد',
      updateApiTitle: 'کلیدهای API سراسری',
      updateApiBtn: 'ذخیره کلیدها',
      apiUpdated: 'کلیدها ذخیره شدند',
      encryptionStatusTitle: 'رمزنگاری',

      // Errors
      err_generic: 'خطا در انجام درخواست',
      err_invalid_credentials: 'اطلاعات ورود نادرست',
      err_invalid_password: 'رمز فعلی اشتباه است',
      err_password_too_short: 'حداقل ۱۰ کاراکتر',
      err_invalid_api_id: 'API ID نامعتبر',
      err_invalid_api_hash: 'API Hash نامعتبر',
      err_invalid_phone: 'شماره تلفن نامعتبر',
      err_invalid_code: 'کد نامعتبر',
      err_code_expired: 'کد منقضی شده',
      err_password_needed: 'رمز 2FA لازم است',
      err_invalid_2fa_password: 'رمز 2FA اشتباه است',
      err_session_expired: 'نشست منقضی شده. دوباره متصل کنید.',
      err_session_unlinked: 'نشستی متصل نیست',
      err_invalid_auth_string: 'رشته سشن نامعتبر',
      err_flood_wait: 'محدودیت تلگرام: {n} ثانیه',
      err_rate_limited: '{n} ثانیه صبر کنید',
      err_setup_locked: 'راه‌اندازی قفل است',
      err_temp_state_missing: 'زمان ورود تمام شد. دوباره کد بگیرید.',
      err_member_revoked: 'کلید لغو شده',
      err_member_expired: 'کلید منقضی شده',
      err_member_limit_reached: 'سقف استفاده پر شده',
      newerUnparsedWarning: 'یک پیام جدیدتر در 777000 ({t}) هست که با قالب‌های شناخته‌شده کد ورود مطابقت نداشت.',
      err_no_otp_found: 'کد ورودی یافت نشد',
      err_cannot_kill_current: 'حذف نشست مرجع مجاز نیست',
      err_unauthorized: 'لطفاً وارد شوید',
      err_accounts_required: 'حداقل یک حساب انتخاب کنید',
      err_account_not_found: 'حساب یافت نشد',
      err_account_forbidden: 'دسترسی به این حساب مجاز نیست',
      err_no_accounts_assigned: 'حسابی تخصیص داده نشده',
    },
  };

  const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

  let currentLang = localStorage.getItem('ta_lang') || 'en';
  if (currentLang !== 'en' && currentLang !== 'fa') currentLang = 'en';

  function localizeNum(val) {
    const s = String(val);
    if (currentLang !== 'fa') return s;
    return s.replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
  }

  function t(key, vars) {
    const dict = TRANSLATIONS[currentLang] || TRANSLATIONS.en;
    let str = dict[key] || TRANSLATIONS.en[key] || key;
    if (vars && typeof vars === 'object') {
      for (const [k, v] of Object.entries(vars)) {
        const formatted = k === 'n' || k === 'r' || k === 'm' ? localizeNum(v) : String(v);
        str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), formatted);
      }
    }
    return str;
  }

  function applyTranslations() {
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'fa' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    });
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-lang') === currentLang);
    });
    document.dispatchEvent(new CustomEvent('ta:langchange', { detail: { lang: currentLang } }));
  }

  function setLang(lang) {
    if (lang !== 'en' && lang !== 'fa') return;
    currentLang = lang;
    localStorage.setItem('ta_lang', lang);
    applyTranslations();
  }

  function initLangSwitch() {
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => setLang(btn.getAttribute('data-lang')));
    });
    applyTranslations();
  }

  window.TA_I18N = {
    t,
    localizeNum,
    setLang,
    getLang: () => currentLang,
    apply: applyTranslations,
    init: initLangSwitch,
  };
})();
