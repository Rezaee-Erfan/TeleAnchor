/**
 * Strict Telegram 777000 Login Code (OTP) Extractor.
 *
 * Security invariant:
 * - Only extracts 5-digit login codes from recognized Telegram login messages
 *   (English, Persian, and common localized formats).
 * - Strips invisible Unicode BiDi/formatting controls (U+200B..200F, U+202A..202E,
 *   U+2060..206F, U+FEFF) that Telegram injects around digits in RTL/localized messages.
 * - Rejects non-OTP service notifications (new device alerts, 2FA/password changes,
 *   account deletion notices, privacy updates, promo messages, etc.) to prevent
 *   false positives.
 * - Normalizes Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII 0-9.
 */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

// Invisible Unicode formatting / BiDi marks Telegram wraps around numbers (especially RTL).
const INVISIBLE_CONTROLS = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
// Non-breaking and exotic spaces normalized to plain ASCII space.
const SPECIAL_SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;

export function normalizeDigits(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const pIdx = PERSIAN_DIGITS.indexOf(ch);
    if (pIdx !== -1) {
      out += String(pIdx);
      continue;
    }
    const aIdx = ARABIC_DIGITS.indexOf(ch);
    if (aIdx !== -1) {
      out += String(aIdx);
      continue;
    }
    out += ch;
  }
  return out;
}

export function normalizeServiceText(rawText: string): string {
  return normalizeDigits(rawText)
    .replace(INVISIBLE_CONTROLS, '')
    .replace(SPECIAL_SPACES, ' ')
    .trim();
}

/**
 * High-confidence explicit login code patterns.
 * Every pattern requires an explicit login/verification code label (or standalone 5-digit body)
 * paired with a strictly standalone 5-digit number (never 4, 6, or part of a phone/IP/date/hash).
 */
const EXPLICIT_OTP_PATTERNS: readonly RegExp[] = [
  // Standalone 5-digit message strictly from 777000
  /^\s*(\d{5})\s*$/,
  // English canonical: "Login code: 12345." / "Login code.\n12345" / "Login code: *12345*"
  /\blogin\s+code\s*(?:is\s*)?[:：.\-]?\s*\*?\*?(?<!\d)(\d{5})(?!\d)\*?\*?/i,
  // English web/app/verification variant
  /\b(?:your\s+)?(?:telegram\s+)?(?:web\s+|app\s+|verification\s+|sign[\s-]?in\s+)?(?:login\s+)?code\s+(?:is\s*)?[:：.\-]?\s*\*?\*?(?<!\d)(\d{5})(?!\d)/i,
  // English alternate: "Verification code: 12345" / "Telegram code: 12345" / "Confirmation code: 12345"
  /\b(?:verification|telegram|confirmation|sign[\s-]?in|auth(?:entication)?|security)\s+code\s*[:：.\-]?\s*\*?\*?(?<!\d)(\d{5})(?!\d)/i,
  // English reversed: "12345 is your Telegram login code"
  /(?<!\d)(\d{5})(?!\d)\s+is\s+your\s+(?:telegram\s+)?(?:login|verification|confirmation|sign[\s-]?in)\s+code/i,
  // English alternate: "Use code 12345 to log in"
  /\b(?:use|enter)\s+(?:the\s+)?code\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)\s+to\s+log\s*in/i,
  // English bare label: "Code: 12345"
  /(?:^|\n)\s*code\s*[:：]\s*\*?\*?(?<!\d)(\d{5})(?!\d)/i,
  // Persian canonical & variants:
  // "کد ورود: 12345", "کد ورود شما: ۱۲۳۴۵", "کد ورود به تلگرام: ۱۲۳۴۵", "کد ورود به حساب تلگرام شما: ۱۲۳۴۵"
  /کد\s+ورود(?:\s+به)?(?:\s+حساب)?(?:\s+(?:کاربری|تلگرام|وب|شما|موقت))*\s*(?:عبارت\s+است\s+از\s*)?[:：.\-]?\s*\*?\*?(?<!\d)(\d{5})(?!\d)/,
  // Persian confirmation/verification variants: "کد تایید: 12345", "کد تأیید ورود به تلگرام: ۱۲۳۴۵"
  /کد\s+(?:تایید|تأیید|فعال[\u200c\s]?سازی)(?:\s+(?:ورود|به|حساب|کاربری|تلگرام|شما))*\s*[:：.\-]?\s*\*?\*?(?<!\d)(\d{5})(?!\d)/,
  // Persian "رمز ورود: 12345"
  /رمز\s+ورود(?:\s+(?:تلگرام|شما|موقت))?\s*[:：.\-]?\s*(?<!\d)(\d{5})(?!\d)/,
  // Russian canonical: "Код для входа в Telegram: 12345" / "Код входа: 12345"
  /код(?:\s+для)?\s+входа(?:\s+в\s+telegram)?\s*[:：.\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // Arabic canonical: "رمز الدخول: 12345" / "رمز تسجيل الدخول: 12345"
  /رمز\s+(?:تسجيل\s+)?الدخول\s*[:：.\-]?\s*(?<!\d)(\d{5})(?!\d)/,
  // Spanish: "Código de inicio de sesión: 12345"
  /c[oó]digo\s+de\s+inicio\s+de\s+sesi[oó]n\s*[:：.\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // Turkish: "Giriş kodu: 12345"
  /giri[sş]\s+kodu\s*[:：.\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // German: "Login-Code: 12345" / "Anmeldecode: 12345"
  /(?:login[\s-]?code|anmeldecode)\s*[:：.\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // French: "Code de connexion : 12345"
  /code\s+de\s+connexion\s*[:：.\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
];

/**
 * Extract a 5-digit Telegram login OTP from a single service message text.
 * Returns null if the message does not contain a genuine Telegram login code.
 */
export function extractTelegramOtp(rawText: string | null | undefined): string | null {
  if (!rawText || typeof rawText !== 'string') return null;
  if (rawText.trim().length === 0 || rawText.length > 4096) return null;

  const normalized = normalizeServiceText(rawText);
  if (!normalized) return null;

  for (const pattern of EXPLICIT_OTP_PATTERNS) {
    const match = pattern.exec(normalized);
    if (match && match[1] && /^\d{5}$/.test(match[1])) {
      return match[1];
    }
  }

  return null;
}

export interface ServiceMessageCandidate {
  id?: number;
  text: string | null | undefined;
  /** Unix timestamp in seconds */
  date: number;
}

export interface ParsedOtpMatch {
  code: string;
  receivedAt: number;
}

export interface OtpScanResult {
  match: ParsedOtpMatch | null;
  scanned: number;
  newestDate: number | null;
  newestMatched: boolean;
  newestHas5Digits: boolean;
}

/**
 * Scan service messages strictly from newest to oldest (by timestamp, tie-broken by message ID)
 * and return the newest valid 5-digit login code plus zero-PII diagnostic metadata.
 */
export function scanLatestOtpFromMessages(
  messages: readonly ServiceMessageCandidate[]
): OtpScanResult {
  const sorted = [...messages].sort((a, b) => {
    if (b.date !== a.date) return b.date - a.date;
    return (b.id ?? 0) - (a.id ?? 0);
  });

  const newest = sorted[0] ?? null;
  const newestNormalized = newest?.text ? normalizeServiceText(newest.text) : '';
  const newestHas5Digits = /(?<!\d)\d{5}(?!\d)/.test(newestNormalized);

  for (let i = 0; i < sorted.length; i++) {
    const msg = sorted[i];
    const code = extractTelegramOtp(msg.text);
    if (code) {
      return {
        match: {
          code,
          receivedAt: Math.floor(msg.date),
        },
        scanned: sorted.length,
        newestDate: newest ? Math.floor(newest.date) : null,
        newestMatched: i === 0,
        newestHas5Digits,
      };
    }
  }

  return {
    match: null,
    scanned: sorted.length,
    newestDate: newest ? Math.floor(newest.date) : null,
    newestMatched: false,
    newestHas5Digits,
  };
}

/**
 * Find the most recent valid 5-digit Telegram login code across service messages.
 */
export function findLatestOtpFromMessages(
  messages: readonly ServiceMessageCandidate[]
): ParsedOtpMatch | null {
  return scanLatestOtpFromMessages(messages).match;
}
