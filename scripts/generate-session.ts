/**
 * TeleAnchor — Standalone Local Session String Generator
 *
 * Use this script from your own home/trusted IP if you prefer generating an
 * MTKruto auth string locally instead of signing in from a Cloudflare datacenter IP.
 *
 * Usage (Node.js 22+):
 *   node scripts/generate-session.ts
 *
 * It connects via WebSocket (the exact same transport TeleAnchor uses on Workers),
 * prompts for API_ID, API_HASH, phone number, verification code, and optional 2FA
 * password, then prints the auth string to paste into TeleAnchor Setup Wizard Mode 1.
 */

import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { Client, StorageMemory, transportProviderWebSocket } from '@mtkruto/browser';

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n=== TeleAnchor Auth String Generator ===');
    console.log('This runs strictly on your machine and never uploads credentials anywhere.\n');

    const apiIdStr = (await rl.question('Telegram API_ID: ')).trim();
    const apiId = Number(apiIdStr);
    if (!Number.isInteger(apiId) || apiId <= 0) {
      throw new Error('API_ID must be a positive integer.');
    }

    const apiHash = (await rl.question('Telegram API_HASH: ')).trim();
    if (!/^[0-9a-fA-F]{32}$/.test(apiHash)) {
      throw new Error('API_HASH must be a 32-character hex string.');
    }

    const client = new Client({
      storage: new StorageMemory(),
      apiId,
      apiHash,
      transportProvider: transportProviderWebSocket({ wss: true }),
      disableUpdates: true,
      appVersion: 'TeleAnchor 1.0',
      deviceModel: 'TeleAnchor Anchor Session',
    });

    await client.start({
      phone: async () => (await rl.question('Phone number (with country code, e.g. +14155552671): ')).trim(),
      code: async () => (await rl.question('Verification code from Telegram/SMS: ')).trim(),
      password: async (hint) =>
        (await rl.question(`2FA cloud password${hint ? ` (hint: ${hint})` : ''}: `)),
    });

    const me = await client.getMe();
    const authString = await client.exportAuthString();
    await client.disconnect();

    console.log('\n--------------------------------------------------------');
    console.log(`Authenticated as: ${me.firstName}${me.username ? ` (@${me.username})` : ''}`);
    console.log('Copy the Auth String below and paste it into TeleAnchor Setup Wizard (Mode 1):');
    console.log('--------------------------------------------------------\n');
    console.log(authString);
    console.log('\n--------------------------------------------------------');
    console.log('Keep this string private — anyone with it can log into your account.\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('\nError:', err instanceof Error ? err.message : err);
  process.exit(1);
});
