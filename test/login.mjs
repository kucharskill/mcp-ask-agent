import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.mjs';
import { execFileSync } from 'node:child_process';
import { findClaude } from '../dist/ask/cli.js';

function currentAccount() {
  const { email, orgId } = JSON.parse(execFileSync(findClaude(), ['auth', 'status', '--json'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  if (!email) throw new Error('An existing signed-in account is required for this check.');
  return { email, orgId };
}

test('interactive sign-in through the official CLI', async () => {
  const before = currentAccount();
  const client = await connect();
  try {
    const reply = await client.callTool({ name: 'login', arguments: { agent: 'claude' } },
      undefined, { timeout: 315_000 });
    assert.ok(!reply.isError, reply.content[0].text);
    assert.equal(reply.structuredContent.loggedIn, true);
    const status = await client.callTool({ name: 'status', arguments: {} });
    assert.equal(status.structuredContent.loggedIn, true);
    const after = currentAccount();
    assert.ok(before.email === after.email && before.orgId === after.orgId, 'Account or organization changed.');
  } finally {
    await client.close();
  }
});
