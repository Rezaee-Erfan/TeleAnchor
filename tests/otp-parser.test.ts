import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTelegramOtp,
  findLatestOtpFromMessages,
  normalizeDigits,
  scanLatestOtpFromMessages,
} from '../src/services/otp-parser.ts';

describe('Telegram 777000 OTP parser', () => {
  it('normalizes Persian and Arabic-Indic digits', () => {
    assert.equal(normalizeDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
    assert.equal(normalizeDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789');
  });

  it('extracts canonical English 5-digit and 6-digit Telegram login codes', () => {
    assert.equal(
      extractTelegramOtp(
        'Login code: 58392. Do not give this code to anyone, even if they say they are from Telegram!'
      ),
      '58392'
    );
    assert.equal(extractTelegramOtp('Login code: 123456.'), '123456');
    assert.equal(
      extractTelegramOtp(
        'Login code: 04219. Do not give this code to anyone, even if they say they are from Telegram!\n\nThis code can be used to log in to your Telegram account. We never ask it for anything else.'
      ),
      '04219'
    );
    assert.equal(
      extractTelegramOtp('Web login code. Dear User, we received a request. Your login code is 99104.'),
      '99104'
    );
    assert.equal(extractTelegramOtp('Use code 73612 to log in to Telegram Desktop.'), '73612');
    assert.equal(extractTelegramOtp('Confirmation code: 31415'), '31415');
  });

  it('extracts Persian Telegram login codes (ASCII and Persian digits)', () => {
    assert.equal(
      extractTelegramOtp('کد ورود: 48291. این کد را در اختیار هیچ‌کس قرار ندهید.'),
      '48291'
    );
    assert.equal(
      extractTelegramOtp('کد ورود شما: ۷۶۵۴۳\nاین کد را حتی به کارمندان تلگرام ندهید.'),
      '76543'
    );
    assert.equal(extractTelegramOtp('کد ورود تلگرام: ۱۲۳۴۵'), '12345');
    assert.equal(extractTelegramOtp('کد تأیید ورود: ۵۴۳۲۱'), '54321');
    assert.equal(extractTelegramOtp('کد تایید: 678901'), '678901');
  });

  it('extracts common localized login codes (Russian, Arabic, Spanish, Turkish, German, French)', () => {
    assert.equal(extractTelegramOtp('Код для входа в Telegram: 11223.'), '11223');
    assert.equal(extractTelegramOtp('رمز الدخول: ٤٤٥٥٦'), '44556');
    assert.equal(extractTelegramOtp('Código de inicio de sesión: 77889'), '77889');
    assert.equal(extractTelegramOtp('Giriş kodu: 90123'), '90123');
    assert.equal(extractTelegramOtp('Login-Code: 34567'), '34567');
    assert.equal(extractTelegramOtp('Code de connexion : 56789'), '56789');
  });

  it('rejects non-OTP Telegram service messages, years, IPs, 4-digit, and 7-digit numbers', () => {
    const newLoginAlert =
      'New login. Dear Reza, we detected a login into your account from a new device on 25/12/2026 at 18:10:00 UTC.\nDevice: iPhone 15\nLocation: Tehran, Iran\nIP: 185.143.234.12';
    assert.equal(extractTelegramOtp(newLoginAlert), null);

    assert.equal(
      extractTelegramOtp(
        'Your Two-Step Verification password has been changed on 25/12/2026. Ticket ID: 98765.'
      ),
      null
    );
    assert.equal(
      extractTelegramOtp('Your account is scheduled for deletion in 7 days. Ref 12345.'),
      null
    );
    assert.equal(
      extractTelegramOtp('ورود جدید به حساب کاربری شما از دستگاه Chrome با کد پیگیری 12345 شناسایی شد.'),
      null
    );
    assert.equal(extractTelegramOtp('Login code: 1234567.'), null);
    assert.equal(extractTelegramOtp('Login code: 1234.'), null);
    assert.equal(extractTelegramOtp('2026'), null);
    assert.equal(
      extractTelegramOtp('Welcome to Telegram! Update version 11.4.2 build 54321 is available.'),
      null
    );
    assert.equal(
      extractTelegramOtp('Telegram Premium is now available with new features for 20265 users!'),
      null
    );
    assert.equal(extractTelegramOtp(''), null);
    assert.equal(extractTelegramOtp(null), null);
    assert.equal(extractTelegramOtp(undefined), null);
  });

  it('returns strictly the newest OTP even when input is ascending/unsorted', () => {
    const match = findLatestOtpFromMessages([
      { id: 1, text: 'Login code: 11111.', date: 1700000100 },
      { id: 3, text: 'Login code: 33333.', date: 1700000350 },
      { id: 2, text: 'Login code: 22222.', date: 1700000200 },
      {
        id: 4,
        text: 'New login. Dear Alice, we detected a login into your account from Chrome.',
        date: 1700000400,
      },
      { id: 5, text: 'Unrelated service message 99999', date: 1700000500 },
    ]);

    assert.deepEqual(match, { code: '33333', receivedAt: 1700000350, messageId: 3 });
  });

  it('returns null when no messages contain a valid OTP', () => {
    assert.equal(
      findLatestOtpFromMessages([
        { text: 'Hello from Telegram', date: 1700000100 },
        { text: 'New login. Dear User, we detected a login into your account.', date: 1700000200 },
      ]),
      null
    );
  });

  it('handles Unicode BiDi marks, NBSP, multiline text, newer phrasing, and standalone codes', () => {
    assert.equal(extractTelegramOtp('کد ورود:\u200e \u2066۹۸۷۶۵\u2069.'), '98765');
    assert.equal(extractTelegramOtp('Login code:\u00a0\u200e43210.'), '43210');
    assert.equal(extractTelegramOtp('Login code.\n\n55123'), '55123');
    assert.equal(extractTelegramOtp('Verification code: 66234.'), '66234');
    assert.equal(extractTelegramOtp('77345 is your Telegram login code.'), '77345');
    assert.equal(extractTelegramOtp('Your code is 88456.'), '88456');
    assert.equal(extractTelegramOtp('Code: 99567'), '99567');
    assert.equal(extractTelegramOtp('Login code: **13579**'), '13579');
    assert.equal(extractTelegramOtp('کد ورود به حساب تلگرام شما: ۲۴۶۸۰'), '24680');
    assert.equal(extractTelegramOtp('کد تایید ورود به تلگرام: ۳۵۷۹۱'), '35791');
    assert.equal(extractTelegramOtp('رمز ورود: 46802'), '46802');
    assert.equal(extractTelegramOtp('  19283  '), '19283');
    assert.equal(extractTelegramOtp('  192834  '), '192834');
  });

  it('extracts the exact real Telegram 777000 login message (753230) and reports keyword_match rule', () => {
    const exactMessage =
      "Login code: 753230. Do not give this code to anyone, even if they say they are from Telegram!\n\n❗️This code can be used to log in to your Telegram account. We never ask it for anything else.\n\nIf you didn't request this code by trying to log in on another device, simply ignore this message.";
    const scan = scanLatestOtpFromMessages([
      { id: 225552, text: exactMessage, date: 1798231692, fromId: '777000' },
    ]);
    assert.deepEqual(scan.match, { code: '753230', receivedAt: 1798231692, messageId: 225552 });
    assert.equal(scan.matchedByRule, 'keyword_match');
    assert.equal(scan.matchedTextLength, exactMessage.length);
    assert.equal(scan.matchedFromId, '777000');
  });

  it('breaks same-second ties by id and sets newerUnparsedMessageAt when falling back >5m', () => {
    const scan = scanLatestOtpFromMessages([
      { id: 10, text: 'Login code: 11111.', date: 1700000300 },
      { id: 12, text: 'Login code: 22222.', date: 1700000300 },
    ]);
    assert.deepEqual(scan.match, { code: '22222', receivedAt: 1700000300, messageId: 12 });
    assert.equal(scan.scanned, 2);
    assert.equal(scan.newestMatched, true);
    assert.equal(scan.newerUnparsedMessageAt, null);

    // 14-day gap with a newer unrecognized message MUST surface newerUnparsedMessageAt
    const staleFallback = scanLatestOtpFromMessages([
      { id: 1, text: 'Login code: 11111.', date: 1700000000 },
      { id: 2, text: 'Unrecognized alert ref 98765', date: 1700000000 + 14 * 86400 },
    ]);
    assert.deepEqual(staleFallback.match, { code: '11111', receivedAt: 1700000000, messageId: 1 });
    assert.equal(staleFallback.newestMatched, false);
    assert.equal(staleFallback.newestHasOtpDigits, true);
    assert.equal(staleFallback.newerUnparsedMessageAt, 1700000000 + 14 * 86400);
  });
});
