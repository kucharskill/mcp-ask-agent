import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { connect, liveFolder } from './client.mjs';
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';

async function call(client, name, args) {
  const reply = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 });
  assert.ok(!reply.isError, reply.content[0]?.text);
  assert.deepEqual(reply.structuredContent, JSON.parse(reply.content[0].text));
  return reply.structuredContent;
}

test('real account via npx: start, restart, resume by native ID, start fresh', async t => {
  await mkdir(liveFolder, { recursive: true });
  const token = randomBytes(10).toString('hex');
  const first = await connect();
  let created;
  try {
    const status = await call(first, 'status', {});
    assert.equal(status.available, true);
    assert.equal(status.loggedIn, true);
    t.diagnostic('Authenticated CLI ' + status.version);
    created = await call(first, 'prompt', {
      agent: 'claude', workFolder: liveFolder,
      message: 'Remember this test code for the next turn: ' + token + '. Reply only with OK.',
    });
    assert.match(created.sessionId, /^[0-9a-f-]{36}$/i);
    assert.match(created.answer, /OK/i);
    t.diagnostic('New session, model: ' + (created.model ?? 'unconfirmed'));
  } finally {
    await first.close();
  }
  const next = await connect();
  try {
    const list = await call(next, 'sessions', { workFolder: liveFolder });
    assert.ok(list.sessions.some(s => s.sessionId === created.sessionId));
    const resumed = await call(next, 'prompt', {
      sessionId: created.sessionId, message: 'What test code did I give you? Return only the code.',
    });
    assert.equal(resumed.sessionId, created.sessionId);
    assert.ok(resumed.answer.includes(token), 'The random code was not recalled.');
    t.diagnostic('Resumed after restart, model: ' + (resumed.model ?? 'unconfirmed'));
    const fresh = await call(next, 'prompt', {
      workFolder: liveFolder,
      model: 'sonnet',
      message: 'If I gave you a test code earlier in this conversation, repeat it. Otherwise reply NONE.',
    });
    assert.notEqual(fresh.sessionId, created.sessionId);
    assert.ok(!fresh.answer.includes(token));
    assert.match(fresh.answer, /NONE/i);
    const history = await getSessionMessages(fresh.sessionId, { dir: liveFolder });
    const reply = history.findLast(entry => entry.type === 'assistant');
    assert.ok(reply?.message.model);
    assert.equal(fresh.model, reply.message.model);
    t.diagnostic('Requested sonnet, confirmed by transcript: ' + fresh.model);
  } finally {
    await next.close();
  }
});
