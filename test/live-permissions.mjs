import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { connect, liveFolder } from './client.mjs';

// Opt-in only. Each agent receives two messages on its real account.
for (const agent of ['claude', 'antigravity']) {
  test(agent + ': acceptEdits, restart, resume in plan', async t => {
    await mkdir(liveFolder, { recursive: true });
    const workFolder = await mkdtemp(join(liveFolder, 'permissions-'));
    const code = randomBytes(8).toString('hex');
    let client = await connect();
    const call = async (name, args) => {
      const reply = await client.callTool({ name, arguments: { agent, ...args } }, undefined, { timeout: 180_000 });
      assert.ok(!reply.isError, reply.isError ? reply.content[0]?.text : undefined);
      return reply.structuredContent;
    };
    try {
      const status = await call('status', {});
      assert.equal(status.loggedIn, true);
      t.diagnostic('Authenticated CLI ' + status.version);
      const first = await call('prompt', {
        workFolder, permissionMode: 'acceptEdits',
        message: 'No tools, files or commands. Remember the code ' + code + ' for one turn. Reply only OK.',
      });
      assert.ok(first.sessionId && first.answer);
      t.diagnostic('First turn returned a native ID.');
      await client.close();
      client = await connect();
      const list = await call('sessions', agent === 'claude' ? { workFolder } : {});
      assert.ok(list.sessions.some(s => s.sessionId === first.sessionId), 'Missing saved session.');
      const resumed = await call('prompt', {
        sessionId: first.sessionId, workFolder,
        message: 'No tools, files or commands. Reply only with the code from my last message.',
      });
      assert.ok(resumed.sessionId === first.sessionId, 'Session changed.');
      assert.ok(resumed.answer.includes(code), 'The agent did not recall the code.');
      assert.equal((await readdir(workFolder)).length, 0);
    } finally { await client.close(); }
  });
}
