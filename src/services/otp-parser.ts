/**
 * Strict Telegram 777000 Login Code (OTP) Extractor.
 *
 * Security invariant:
 * - Only extracts 5-digit or 6-digit login codes from recognized Telegram login messages
 *   (English, Persian, and common localized formats).
 * - Prioritizes explicit login-code keyword context before standalone-digit fallback.
 * - Strips invisible Unicode BiDi/formatting controls (U+200B..200F, U+202A..202E,
 *   U+2060..206F, U+FEFF) that Telegram injects around digits in RTL/localized messages.
 * - Rejects non-OTP service notifications (new device alerts, 2FA/password changes,
 *   account deletion notices, IP addresses, years like 2026, timestamps, 4-digit or 7+-digit numbers).
 * - Normalizes Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII 0-9.
 */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

const INVISIBLE_CONTROLS = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const SPECIAL_SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;

const NEWER_UNPARSED_GAP_SECONDS = 5 * 60; // 5 minutes

export type OtpMatchRule = 'keyword_match' | 'standalone_digits';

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
 * High-confidence explicit login code keyword patterns (5-digit or 6-digit codes).
 * Checked BEFORE the standalone-digits fallback.
 */
const KEYWORD_OTP_PATTERNS: readonly RegExp[] = [
  // English canonical: "Login code: 753230." / "Login code.\n12345" / "Login code: *12345*"
  /\blogin\s+code\s*(?:is\s*)?[:：.\-]?\s*\*?\*?(?<!\d)(\d{5,6})(?!\d)\*?\*?/i,
  // English web/app/verification variant
  /\b(?:your\s+)?(?:telegram\s+)?(?:web\s+|app\s+|verification\s+|sign[\s-]?in\s+)?(?:login\s+)?code\s+(?:is\s*)?[:：.\-]?\s*\*?\*?(?<!\d)(\d{5,6})(?!\d)/i,
  // English alternate: "Verification code: 12345" / "Telegram code: 123456"
  /\b(?:verification|telegram|confirmation|sign[\s-]?in|auth(?:entication)?|security)\s+code\s*[:：.\-]?\s*\*?\*?(?<!\d)(\d{5,6})(?!\d)/i,
  // English reversed: "12345 is your Telegram login code"
  /(?<!\d)(\d{5,6})(?!\d)\s+is\s+your\s+(?:telegram\s+)?(?:login|verification|confirmation|sign[\s-]?in)\s+code/i,
  // English alternate: "Use code 12345 to log in"
  /\b(?:use|enter)\s+(?:the\s+)?code\s*[:：\-]?\s*(?<!\d)(\d{5,6})(?!\d)\s+to\s+log\s*in/i,
  // English bare label: "Code: 12345"
  /(?:^|\n)\s*code\s*[:：]\s*\*?\*?(?<!\d)(\d{5,6})(?!\d)/i,
  // Persian canonical & variants
  /کد\s+ورود(?:\s+به)?(?:\s+حساب)?(?:\s+(?:کاربری|تلگرام|وب|شما|موقت))*\s*(?:عبارت\s+است\s+از\s*)?[:：.\-]?\s*\*?\*?(?<!\d)(\d{5,6})(?!\d)/,
  // Persian confirmation/verification variants
  /کد\s+(?:تایید|تأیید|فعال[\u200c\s]?سازی)(?:\s+(?:ورود|به|حساب|کاربری|تلگرام|شما))*\s*[:：.\-]?\s*\*?\*?(?<!\d)(\d{5,6})(?!\d)/,
  // Persian "رمز ورود: 12345"
  /رمز\s+ورود(?:\s+(?:تلگرام|شما|موقت))?\s*[:：.\-]?\s*(?<!\d)(\d{5,6})(?!\d)/,
  // Russian canonical
  /код(?:\s+для)?\s+входа(?:\s+в\s+telegram)?\s*[:：.\-]?\s*(?<!\d)(\d{5,6})(?!\d)/i,
  // Arabic canonical
  /رمز\s+(?:تسجيل\s+)?الدخول\s*[:：.\-]?\s*(?<!\d)(\d{5,6})(?!\d)/,
  // Spanish
  /c[oó]digo\s+de\s+inicio\s+de\s+sesi[oó]n\s*[:：.\-]?\s*(?<!\d)(\d{5,6})(?!\d)/i,
  // Turkish
  /giri[sş]\s+kodu\s*[:：.\-]?\s*(?<!\d)(\d{5,6})(?!\d)/i,
  // German
  /(?:login[\s-]?code|anmeldecode)\s*[:：.\-]?\s*(?<!\d)(\d{5,6})(?!\d)/i,
  // French
  /code\s+de\s+connexion\s*[:：.\-]?\s*(?<!\d)(\d{5,6})(?!\d)/i,
];

const STANDALONE_OTP_PATTERN = /^\s*(\d{5,6})\s*$/;

export interface ExtractedOtp {
  code: string;
  rule: OtpMatchRule;
  textLength: number;
}

export function extractTelegramOtpWithMeta(rawText: string | null | undefined): ExtractedOtp | null {
  if (!rawText || typeof rawText !== 'string') return null;
  if (rawText.trim().length === 0 || rawText.length > 4096) return null;

  const normalized = normalizeServiceText(rawText);
  if (!normalized) return null;

  for (const pattern of KEYWORD_OTP_PATTERNS) {
    const match = pattern.exec(normalized);
    if (match && match[1] && /^\d{5,6}$/.test(match[1])) {
      return {
        code: match[1],
        rule: 'keyword_match',
        textLength: rawText.length,
      };
    }
  }

  const standalone = STANDALONE_OTP_PATTERN.exec(normalized);
  if (standalone && standalone[1] && /^\d{5,6}$/.test(standalone[1])) {
    return {
      code: standalone[1],
      rule: 'standalone_digits',
      textLength: rawText.length,
    };
  }

  return null;
}

/**
 * Extract a 5-digit or 6-digit Telegram login OTP from a single service message text.
 */
export function extractTelegramOtp(rawText: string | null | undefined): string | null {
  return extractTelegramOtpWithMeta(rawText)?.code ?? null;
}

export interface ServiceMessageCandidate {
  id?: number;
  text: string | null | undefined;
  /** Unix timestamp in seconds */
  date: number;
  /** Sender/peer ID verified upstream as 777000 */
  fromId?: string | null;
}

export interface ParsedOtpMatch {
  code: string;
  receivedAt: number;
  messageId: number | null;
}

export interface OtpScanResult {
  match: ParsedOtpMatch | null;
  scanned: number;
  newestMessageId: number | null;
  newestDate: number | null;
  matchedMessageId: number | null;
  matchedByRule: OtpMatchRule | null;
  matchedTextLength: number | null;
  matchedFromId: string | null;
  newestMatched: boolean;
  newestHasOtpDigits: boolean;
  newerUnparsedMessageAt: number | null;
}

/**
 * Sort service messages strictly newest-first by (date DESC, id DESC),
 * return immediately on the first valid OTP match, and flag if a newer
 * message exists in 777000 (>5m newer than matched OTP) that failed to parse.
 */
export function scanLatestOtpFromMessages(
  messages: readonly ServiceMessageCandidate[]
): OtpScanResult {
  const sorted = [...messages].sort((a, b) => {
    if (b.date !== a.date) return b.date - a.date;
    return (b.id ?? 0) - (a.id ?? 0);
  });

  const newest = sorted[0] ?? null;
  const newestDate = newest ? Math.floor(newest.date) : null;
  const newestMessageId = newest?.id ?? null;
  const newestNormalized = newest?.text ? normalizeServiceText(newest.text) : '';
  const newestHasOtpDigits = /(?<!\d)\d{5,6}(?!\d)/.test(newestNormalized);

  for (let i = 0; i < sorted.length; i++) {
    const msg = sorted[i];
    const extracted = extractTelegramOtpWithMeta(msg.text);
    if (extracted) {
      const receivedAt = Math.floor(msg.date);
      const newerUnparsedMessageAt =
        newestDate !== null && newestDate - receivedAt > NEWER_UNPARSED_GAP_SECONDS
          ? newestDate
          : null;

      return {
        match: {
          code: extracted.code,
          receivedAt,
          messageId: msg.id ?? null,
        },
        scanned: sorted.length,
        newestMessageId,
        newestDate,
        matchedMessageId: msg.id ?? null,
        matchedByRule: extracted.rule,
        matchedTextLength: extracted.textLength,
        matchedFromId: msg.fromId ?? null,
        newestMatched: i === 0,
        newestHasOtpDigits,
        newerUnparsedMessageAt,
      };
    }
  }

  return {
    match: null,
    scanned: sorted.length,
    newestMessageId,
    newestDate,
    matchedMessageId: null,
    matchedByRule: null,
    matchedTextLength: null,
    matchedFromId: null,
    newestMatched: false,
    newestHasOtpDigits,
    newerUnparsedMessageAt: newestDate,
  };
}

export function findLatestOtpFromMessages(
  messages: readonly ServiceMessageCandidate[]
): ParsedOtpMatch | null {
  return scanLatestOtpFromMessages(messages).match;
}
