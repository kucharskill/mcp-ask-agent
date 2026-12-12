import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { connect, liveFolder } from './client.mjs';

test('packed MCP contract via npx', async t => {
  await mkdir(liveFolder, { recursive: true });
  const client = await connect();
  t.after(() => client.close());
  const call = (name, args) => client.callTool({ name, arguments: args });
  await t.test('four tools and provider-neutral schemas', async () => {
    const { tools } = await client.listTools();
    const keys = Object.fromEntries(tools.map(tool => [tool.name, Object.keys(tool.inputSchema.properties).sort()]));
    assert.deepEqual(keys, {
      status: ['agent'], login: ['agent'], sessions: ['agent', 'workFolder'],
      prompt: ['agent', 'message', 'model', 'permissionMode', 'sessionId', 'workFolder'],
    });
    for (const tool of tools) {
      assert.equal(tool.inputSchema.properties.agent.default, 'claude');
      assert.deepEqual(tool.inputSchema.properties.agent.enum, ['claude', 'antigravity']);
      assert.ok(tool.outputSchema);
      assert.equal(tool.inputSchema.additionalProperties, false);
    }
    const schema = tools.find(t => t.name === 'prompt').inputSchema;
    assert.deepEqual(schema.required, ['message']);
    assert.equal(schema.properties.permissionMode.default, 'plan');
    assert.deepEqual(schema.properties.permissionMode.enum, ['plan', 'acceptEdits', 'auto', 'bypassPermissions']);
  });
  await t.test('Antigravity status does not require logging in', async () => {
    const status = await call('status', { agent: 'antigravity' });
    assert.ok(!status.isError, status.content[0].text);
    assert.deepEqual(Object.keys(status.structuredContent).sort(), ['available', 'loggedIn', 'version']);
    assert.equal(typeof status.structuredContent.available, 'boolean');
  });
  await t.test('discovery and validation without installed CLIs', async () => {
    const missing = liveFolder + '/' + randomUUID();
    const isolated = await connect({ CLAUDE_CLI_PATH: missing, AGY_CLI_PATH: missing });
    const invoke = (name, args) => isolated.callTool({ name, arguments: args });
    try {
      assert.equal((await isolated.listTools()).tools.length, 4);
      for (const agent of ['claude', 'antigravity']) {
        const status = await invoke('status', { agent });
        assert.deepEqual(status.structuredContent, { available: false, loggedIn: null, version: null });
      }
      const request = await invoke('prompt', { message: 'Hello' });
      assert.equal(request.isError, true);
      assert.match(request.content[0].text, /Claude Code.*plan/);
      assert.ok(!request.content[0].text.includes(missing));
      const alternate = await invoke('prompt', { message: 'Hello', agent: 'antigravity', permissionMode: 'auto' });
      assert.equal(alternate.isError, true);
      assert.match(alternate.content[0].text, /Antigravity/);
      assert.ok(!alternate.content[0].text.includes(missing));
    } finally { await isolated.close(); }
  });
  await t.test('real CLI status exposes no account details', async () => {
    const status = await call('status', {});
    assert.ok(!status.isError, status.content[0].text);
    assert.deepEqual(Object.keys(status.structuredContent).sort(), ['available', 'loggedIn', 'version']);
    assert.deepEqual(status.structuredContent, JSON.parse(status.content[0].text));
  });
  await t.test('list sessions in a real directory', async () => {
    const reply = await call('sessions', { agent: 'claude', workFolder: liveFolder });
    assert.ok(!reply.isError, reply.content[0].text);
    assert.ok(Array.isArray(reply.structuredContent.sessions));
    for (const item of reply.structuredContent.sessions) {
      assert.ok(item.sessionId && item.updatedAt);
    }
  });
  const errors = [
    ['unknown adapter', 'status', { agent: 'unsupported' }],
    ['relative directory', 'sessions', { workFolder: './relative' }],
    ['nonexistent directory', 'sessions', { workFolder: liveFolder + '/' + randomUUID() }],
    ['missing message', 'prompt', {}],
    ['blank message', 'prompt', { message: '  ' }],
    ['blank sessionId', 'prompt', { message: 'hello', sessionId: '' }],
    ['old caller-defined ID', 'prompt', { message: 'hello', sessionId: 'old-parent' }],
    ['unknown native ID', 'prompt', { message: 'hello', sessionId: randomUUID(), workFolder: liveFolder }],
    ['no control flags in model', 'prompt', { message: 'hello', model: '--help' }],
    ['unknown permission mode', 'prompt', { message: 'hello', permissionMode: 'accept-edits' }],
    ['raw permission flag', 'prompt', { message: 'hello', dangerouslySkipPermissions: true }],
    ['Antigravity folder filter', 'sessions', { agent: 'antigravity', workFolder: liveFolder }],
    ['Antigravity session key', 'prompt', { agent: 'antigravity', message: 'hello', sessionId: 'old-key' }],
    ['Antigravity CLI option', 'prompt', { agent: 'antigravity', message: 'hello', model: '--help' }],
  ];
  for (const [label, name, args] of errors) {
    await t.test('reject ' + label, async () => {
      const reply = await call(name, args);
      assert.equal(reply.isError, true);
      assert.ok(reply.content[0].text);
    });
  }
});
