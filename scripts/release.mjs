/**
 * Local, runner-free GitHub Release publisher for TeleAnchor.
 *
 * Usage:
 *   npm run release -- v2.0.6
 *   npm run release -- v2.0.6 --dry-run
 *   npm run release -- v2.0.6 --skip-push
 *
 * Builds and verifies `dist/teleanchor-worker.mjs` + `.sha256` locally,
 * creates/pushes the tag if needed, and uploads directly to GitHub Releases
 * via REST API (using GITHUB_TOKEN / GH_TOKEN) — zero GitHub Actions runners.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const BUNDLE_NAME = 'teleanchor-worker.mjs';
const SHA_NAME = 'teleanchor-worker.mjs.sha256';
const BUNDLE_PATH = path.join(DIST_DIR, BUNDLE_NAME);
const SHA_PATH = path.join(DIST_DIR, SHA_NAME);

function parseArgs(argv) {
  let tag = '';
  let dryRun = false;
  let skipPush = false;
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--skip-push') skipPush = true;
    else if (!arg.startsWith('-') && !tag) tag = arg.trim();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!tag || !/^v\d+\.\d+\.\d+(-[\w.]+)?$/.test(tag)) {
    throw new Error('Provide a semantic version tag, e.g. `npm run release -- v2.0.6`.');
  }
  return { tag, dryRun, skipPush };
}

function run(cmd, args, { capture = false } = {}) {
  let command = cmd;
  let commandArgs = args;
  let useShell = false;

  if (cmd === 'npm') {
    if (process.env.npm_execpath) {
      command = process.execPath;
      commandArgs = [process.env.npm_execpath, ...args];
    } else if (process.platform === 'win32') {
      command = `npm.cmd ${args.join(' ')}`;
      commandArgs = [];
      useShell = true;
    }
  }

  const result = spawnSync(command, commandArgs, {
    cwd: ROOT,
    stdio: capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: useShell,
  });
  if (result.status !== 0) {
    const detail = capture ? (result.stderr || result.stdout || '').trim() : '';
    throw new Error(`${cmd} ${args.join(' ')} failed${detail ? `: ${detail}` : ''}`);
  }
  return capture ? (result.stdout || '').trim() : '';
}

function hasLocalTag(tag) {
  const res = spawnSync('git', ['rev-parse', '--verify', `refs/tags/${tag}`], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  return res.status === 0;
}

function parseOwnerRepo() {
  const url = run('git', ['remote', 'get-url', 'origin'], { capture: true });
  const match = url.match(/github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
  if (!match) {
    throw new Error(`Could not parse GitHub owner/repo from origin URL: ${url}`);
  }
  return { owner: match[1], repo: match[2] };
}

async function githubRequest(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'TeleAnchor-Local-Release',
      ...(options.headers || {}),
    },
  });
  return res;
}

async function publishViaApi({ owner, repo, tag, token }) {
  const base = `https://api.github.com/repos/${owner}/${repo}`;
  const getRes = await githubRequest(`${base}/releases/tags/${encodeURIComponent(tag)}`, token);

  let release;
  if (getRes.status === 200) {
    release = await getRes.json();
    console.log(`Updating existing release ${tag} (id: ${release.id})...`);
  } else if (getRes.status === 404) {
    const createRes = await githubRequest(`${base}/releases`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: tag,
        name: tag,
        draft: false,
        prerelease: tag.includes('-'),
        generate_release_notes: true,
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Failed to create release (${createRes.status}): ${await createRes.text()}`);
    }
    release = await createRes.json();
    console.log(`Created release ${tag} (id: ${release.id}).`);
  } else {
    throw new Error(`Failed to query release (${getRes.status}): ${await getRes.text()}`);
  }

  const uploadBase = release.upload_url.replace(/\{\?.*\}$/, '');
  const existingAssets = Array.isArray(release.assets) ? release.assets : [];

  const assetsToUpload = [
    { name: BUNDLE_NAME, filePath: BUNDLE_PATH, contentType: 'application/javascript; charset=utf-8' },
    { name: SHA_NAME, filePath: SHA_PATH, contentType: 'text/plain; charset=utf-8' },
  ];

  for (const asset of assetsToUpload) {
    const old = existingAssets.find((a) => a.name === asset.name);
    if (old) {
      const delRes = await githubRequest(`${base}/releases/assets/${old.id}`, token, {
        method: 'DELETE',
      });
      if (!delRes.ok && delRes.status !== 404) {
        throw new Error(`Failed to remove old asset ${asset.name} (${delRes.status})`);
      }
    }

    const body = await fs.readFile(asset.filePath);
    const upRes = await githubRequest(
      `${uploadBase}?name=${encodeURIComponent(asset.name)}`,
      token,
      {
        method: 'POST',
        headers: {
          'Content-Type': asset.contentType,
          'Content-Length': String(body.byteLength),
        },
        body,
      }
    );
    if (!upRes.ok) {
      throw new Error(`Failed to upload ${asset.name} (${upRes.status}): ${await upRes.text()}`);
    }
    console.log(`Uploaded ${asset.name} (${body.byteLength} bytes).`);
  }

  console.log(`\nRelease published: ${release.html_url}`);
}

async function main() {
  const { tag, dryRun, skipPush } = parseArgs(process.argv.slice(2));
  const { owner, repo } = parseOwnerRepo();

  console.log(`=== TeleAnchor Local Release (${tag}) ===`);
  run('npm', ['run', 'typecheck']);
  run('npm', ['test']);
  run('npm', ['run', 'build:release']);
  run(process.execPath, ['--test', 'tests/release-bundle.test.ts']);

  const shaLine = (await fs.readFile(SHA_PATH, 'utf8')).trim();
  console.log(`\nReady: dist/${BUNDLE_NAME} & dist/${SHA_NAME}`);
  console.log(`Checksum: ${shaLine}`);

  if (dryRun) {
    console.log('\n--dry-run enabled: skipping git tag/push and GitHub upload.');
    return;
  }

  if (!skipPush) {
    if (!hasLocalTag(tag)) {
      console.log(`\nCreating tag ${tag}...`);
      run('git', ['tag', tag]);
    }
    console.log(`Pushing tag ${tag} to origin...`);
    run('git', ['push', 'origin', tag]);
  }

  const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (!token) {
    console.log('\nNo GITHUB_TOKEN / GH_TOKEN found — artifacts are ready for instant upload:');
    console.log(`  1. Open: https://github.com/${owner}/${repo}/releases/new?tag=${encodeURIComponent(tag)}`);
    console.log(`  2. Attach:`);
    console.log(`     - ${BUNDLE_PATH}`);
    console.log(`     - ${SHA_PATH}`);
    console.log('  3. Click "Generate release notes" -> "Publish release".');
    console.log('\nTo upload automatically next time, set GITHUB_TOKEN (Contents: Read and write).');
    return;
  }

  await publishViaApi({ owner, repo, tag, token });
}

main().catch((err) => {
  console.error('\nrelease failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
