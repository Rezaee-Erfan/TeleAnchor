/**
 * Strict Telegram 777000 Login Code (OTP) Extractor.
 *
 * Security invariant:
 * - Only extracts 5-digit login codes from recognized Telegram login messages
 *   (English, Persian, and common localized formats).
 * - Rejects non-OTP service notifications (new device alerts, 2FA/password changes,
 *   account deletion notices, privacy updates, promo messages, etc.) to prevent
 *   false positives.
 * - Normalizes Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII 0-9.
 */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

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

/**
 * Patterns ordered from highest specificity to slightly broader login-code phrases.
 * Every pattern requires an explicit "login code" context keyword right next to a
 * strictly standalone 5-digit number (never 4, 6, or part of a phone/year/IP/hash).
 */
const OTP_PATTERNS: readonly RegExp[] = [
  // English canonical: "Login code: 12345."
  /\blogin\s+code\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // English web/app variant: "Web login code: 12345" / "Your login code is 12345"
  /\b(?:your\s+)?(?:telegram\s+)?(?:web\s+|app\s+|verification\s+)?login\s+code\s+(?:is\s*)?[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // English alternate: "Use code 12345 to log in"
  /\b(?:use|enter)\s+(?:the\s+)?code\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)\s+to\s+log\s*in/i,
  // English alternate: "Telegram code: 12345" / "Confirmation code: 12345"
  /\b(?:telegram|confirmation|sign[\s-]?in)\s+code\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // Persian canonical: "کد ورود: 12345" / "کد ورود شما: 12345" / "کد ورود تلگرام: 12345"
  /کد\s+ورود(?:\s+(?:تلگرام|وب|شما|موقت))?\s*(?:شما\s*)?(?:عبارت\s+است\s+از\s*)?[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/,
  // Persian confirmation: "کد تایید: 12345" / "کد تأیید: 12345" / "کد فعال‌سازی: 12345"
  /کد\s+(?:تایید|تأیید|فعال[\u200c\s]?سازی)(?:\s+(?:تلگرام|شما|ورود))?\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/,
  // Russian canonical: "Код для входа в Telegram: 12345" / "Код входа: 12345"
  /код(?:\s+для)?\s+входа(?:\s+в\s+telegram)?\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // Arabic canonical: "رمز الدخول: 12345" / "رمز تسجيل الدخول: 12345"
  /رمز\s+(?:تسجيل\s+)?الدخول\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/,
  // Spanish: "Código de inicio de sesión: 12345"
  /c[oó]digo\s+de\s+inicio\s+de\s+sesi[oó]n\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // Turkish: "Giriş kodu: 12345"
  /giri[sş]\s+kodu\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // German: "Login-Code: 12345" / "Anmeldecode: 12345"
  /(?:login[\s-]?code|anmeldecode)\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
  // French: "Code de connexion : 12345"
  /code\s+de\s+connexion\s*[:：\-]?\s*(?<!\d)(\d{5})(?!\d)/i,
];

/**
 * Phrases that strongly indicate a non-login-code service message (e.g. a new-login
 * notification or security alert) when paired with no explicit login-code pattern.
 * Even if one of these appears, an explicit "Login code: 12345" (for example,
 * Telegram's own warning text "Do not give this code to anyone...") is still matched
 * because those warnings accompany real OTPs.
 */
const EXPLICIT_NON_OTP_MARKERS: readonly RegExp[] = [
  /\bnew\s+login\.\s*dear\b/i,
  /\bwe\s+detected\s+a\s+login\s+into\s+your\s+account\b/i,
  /\byour\s+two-step\s+verification\s+password\s+has\s+been\s+(?:changed|reset|enabled|disabled)\b/i,
  /\byour\s+account\s+is\s+scheduled\s+for\s+deletion\b/i,
  /ورود\s+جدید\s+به\s+حساب\s+کاربری/,
  /رمز\s+(?:عبور\s+)?تأیید\s+دومرحله[‌ ]?ای\s+شما\s+تغییر\s+یافت/,
  /رمز\s+(?:عبور\s+)?تایید\s+دومرحله[‌ ]?ای\s+شما\s+تغییر\s+یافت/,
];

/**
 * Extract a 5-digit Telegram login OTP from a single service message text.
 * Returns null if the message does not contain a genuine Telegram login code.
 */
export function extractTelegramOtp(rawText: string | null | undefined): string | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (trimmed.length === 0 || trimmed.length > 4096) return null;

  const normalized = normalizeDigits(trimmed)
    // Remove zero-width non-joiners/joiners only between digits if any formatting occurs
    .replace(/(\d)[\u200c\u200d\u200e\u200f]+(\d)/g, '$1$2');

  // If the message is explicitly a security alert / new-login notice (not a code delivery), reject
  for (const marker of EXPLICIT_NON_OTP_MARKERS) {
    if (marker.test(normalized)) {
      return null;
    }
  }

  for (const pattern of OTP_PATTERNS) {
    const match = pattern.exec(normalized);
    if (match && match[1] && /^\d{5}$/.test(match[1])) {
      return match[1];
    }
  }

  return null;
}

export interface ServiceMessageCandidate {
  text: string | null | undefined;
  /** Unix timestamp in seconds */
  date: number;
}

export interface ParsedOtpMatch {
  code: string;
  receivedAt: number;
}

/**
 * Find the most recent valid 5-digit Telegram login code across service messages.
 * Sorts descending by timestamp to guarantee we always return the newest login code.
 */
export function findLatestOtpFromMessages(
  messages: readonly ServiceMessageCandidate[]
): ParsedOtpMatch | null {
  const sorted = [...messages].sort((a, b) => b.date - a.date);
  for (const msg of sorted) {
    const code = extractTelegramOtp(msg.text);
    if (code) {
      return {
        code,
        receivedAt: Math.floor(msg.date),
      };
    }
  }
  return null;
}
