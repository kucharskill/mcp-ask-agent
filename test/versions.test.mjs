import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextVersion } from '../scripts/versions.mjs';

test('one version per commit, including documentation', () => {
  const commits = ['Update usage', 'Change schema\n\nRelease-Bump: minor', 'Update examples', 'Release-Bump: major'];
  let version = '2.0.0';
  assert.deepEqual(commits.map(message => (version = nextVersion(version, message))),
    ['2.0.1', '2.1.0', '2.1.1', '3.0.0']);
});

test('reject invalid and conflicting version requests', () => {
  assert.throws(() => nextVersion('2.0.0', 'Release-Bump: feature'));
  assert.throws(() => nextVersion('2.0.0', 'Release-Bump: minor\nRelease-Bump: major'));
});
