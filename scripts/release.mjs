import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { nextVersion } from './versions.mjs';

const repository = 'kucharskill/mcp-ask-agent';
const pkg = 'mcp-ask-agent';
const initial = 'd16204fadfa98fffc30c9cb9a907e14d2320f502';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const tagCommit = name => git('tag', '--list', name) ? git('rev-parse', 'refs/tags/' + name + '^{commit}') : null;

async function github(path, body) {
  const response = await fetch('https://api.github.com/repos/' + repository + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + process.env.GH_TOKEN,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: body && JSON.stringify(body),
  });
  if (response.status === 404 && !body) return null;
  if (!response.ok) throw new Error('GitHub request failed: ' + response.status);
  return response.json();
}

async function registry(version) {
  const response = await fetch('https://registry.npmjs.org/' + pkg + '/' + version, {
    headers: { 'cache-control': 'no-cache' },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Registry check failed: ' + response.status);
  return response.json();
}

async function publish(version, dir) {
  const archive = './dist/' + pkg + '-' + version + '.tgz';
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(resolve(dir, archive))).digest('base64');
  if (!(await registry(version))) {
    execFileSync('npm', ['publish', archive, '--access', 'public', '--tag', 'latest', '--provenance'],
      { cwd: dir, stdio: 'inherit' });
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    const current = await registry(version);
    if (current && current.dist.integrity !== integrity) throw new Error('Published archive mismatch.');
    if (current && (await registry('latest'))?.version === version) return;
    await wait(10000);
  }
  throw new Error('Registry confirmation pending for ' + version);
}

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== repository ||
    process.env.GITHUB_REF !== 'refs/heads/main' || !process.env.GH_TOKEN) {
  throw new Error('Run only on the main branch in GitHub Actions.');
}
git('fetch', 'origin', 'refs/heads/main:refs/remotes/origin/main', '--tags');
git('config', 'user.name', 'github-actions[bot]');
git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
git('merge-base', '--is-ancestor', initial, 'origin/main');
if (tagCommit('v2.0.0') !== initial) throw new Error('Invalid bootstrap tag.');
const pending = git('rev-list', '--reverse', '--topo-order', initial + '..origin/main').split('\n').filter(Boolean);
let previous = '2.0.0';
for (const source of pending) {
  const marker = 'release-source-' + source;
  const assigned = tagCommit(marker);
  const version = assigned ? JSON.parse(git('show', assigned + ':package.json')).version
    : nextVersion(previous, git('log', '-1', '--format=%B', source));
  const tag = 'v' + version;
  if (assigned && (git('rev-parse', assigned + '^') !== source || tagCommit(tag) !== assigned)) {
    throw new Error('Inconsistent release assignment for ' + source);
  }
  previous = version;
  if (assigned && await github('/releases/tags/' + tag)) continue;
  if (!assigned && tagCommit(tag)) throw new Error('Version already assigned: ' + tag);

  // Work on a detached runner checkout. The version commit never updates main.
  git('switch', '--detach', assigned ?? source);
  if (!assigned) {
    execFileSync('npm', ['version', version, '--no-git-tag-version', '--ignore-scripts'], { stdio: 'inherit' });
    git('add', 'package.json', 'package-lock.json');
    git('commit', '-m', 'Release ' + tag + ' from ' + source);
    git('tag', marker);
    git('tag', tag);
    git('push', '--atomic', 'origin', 'refs/tags/' + marker, 'refs/tags/' + tag);
  }
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  if (manifest.name !== pkg || manifest.version !== version) throw new Error('Wrong package identity.');
  execFileSync('npm', ['ci', '--ignore-scripts', '--omit=optional'], { stdio: 'inherit' });
  execFileSync('npm', ['test'], { stdio: 'inherit' });
  await publish(version, process.cwd());
  await github('/releases', {
    tag_name: tag, name: tag,
    body: git('log', '-1', '--format=%s', source) + '\n\nSource: ' + source,
  });
  console.log('Released ' + source + ' as ' + tag);
}
