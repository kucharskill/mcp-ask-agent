import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
assert.equal(pkg.name, 'mcp-ask-agent');
const archive = `dist/${pkg.name}-${pkg.version}.tgz`;
const files = ['LICENSE', 'README.md', 'package.json'];
for (const part of ['adapter', 'antigravity', 'claude', 'cli', 'index', 'server']) {
  for (const ext of ['js', 'd.ts']) files.push(`dist/ask/${part}.${ext}`);
}
const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split(/\r?\n/);
assert.deepEqual(entries.sort(), files.map(file => 'package/' + file).sort());
for (const file of files) {
  const packed = execFileSync('tar', ['-xOzf', archive, 'package/' + file]);
  assert.ok(packed.equals(readFileSync(file)), `Unexpected contents: ${file}`);
  assert.ok(!/(?:[A-Za-z]:[\\/](?:Users|mcp|mpc)[\\/]|\/(?:home|Users)\/|BEGIN [A-Z ]*PRIVATE KEY|github_pat_|ghp_|sk-ant-|npm_[\da-zA-Z]{20,})/i.test(packed.toString()),
    `Review sensitive content in ${file}`);
}
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(archive)).digest('base64');
console.log(`${archive}: ${files.length} files, ${integrity}`);
