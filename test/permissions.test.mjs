import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { permissionModes } from '../dist/ask/adapter.js';
import { claudePermissions } from '../dist/ask/claude.js';
import { agyArgs, checkInit, modeRejected, parseSessions } from '../dist/ask/antigravity.js';

const sessionId = randomUUID();
const message = 'A private message';
for (const mode of permissionModes) {
  test('per-turn permissions: ' + mode, () => {
    const options = claudePermissions(mode);
    assert.equal(options.permissionMode, mode);
    assert.equal(Boolean(options.allowDangerouslySkipPermissions), mode === 'bypassPermissions');
    assert.deepEqual(options.tools, mode === 'plan' ? [] : { type: 'preset', preset: 'claude_code' });

    const args = agyArgs({ message, sessionId, permissionMode: mode, model: 'example' });
    const flag = name => args[args.indexOf(name) + 1];
    assert.equal(flag('--mode'), ['acceptEdits', 'bypassPermissions'].includes(mode) ? 'accept-edits' : mode);
    assert.equal(flag('--conversation'), sessionId);
    assert.equal(flag('--model'), 'example');
    assert.ok(args.includes('--sandbox'));
    assert.equal(args.includes('--disable-slash-commands'), mode !== 'plan');
    assert.ok(!args.includes(message));
    assert.equal(args.includes('--dangerously-skip-permissions'), mode === 'bypassPermissions');
    if (mode === 'plan') {
      const { permissions } = JSON.parse(flag('--settings'));
      assert.ok(permissions.deny.includes('command(*)') && permissions.deny.includes('write_file(*)'));
    }
    const policy = mode === 'bypassPermissions' ? 'always-proceed' : 'request-review';
    const event = { init: { permission_mode: policy }, conversation_id: sessionId };
    assert.equal(checkInit(event, mode, sessionId), sessionId);
    assert.throws(() => checkInit(event, mode, randomUUID()), /session/);
    assert.throws(() => checkInit({ ...event, init: { permission_mode: 'other' } }, mode), /permissionMode/);
    assert.throws(() => checkInit({ ...event, init: { ...event.init, agent_mode: 'default' } }, mode), /permissionMode/);
  });
}

test('resuming a conversation does not carry over elevated permissions', () => {
  agyArgs({ message, sessionId, permissionMode: 'bypassPermissions' });
  assert.deepEqual(agyArgs({ message, sessionId }), agyArgs({ message, sessionId, permissionMode: 'plan' }));
  assert.ok(!agyArgs({ message }).includes('--conversation'));
  assert.deepEqual(claudePermissions(), { permissionMode: 'plan', tools: [] });
  assert.throws(() => agyArgs({ message, model: '--help' }), /Invalid model/);
  assert.throws(() => agyArgs({ message: '  /usage' }), /slash command/);
});

test('recognize an unavailable mode without echoing diagnostics', () => {
  assert.ok(modeRejected('Warning: auto mode is unavailable, continuing in default mode.'));
  assert.ok(modeRejected('Auto mode not available on this platform.'));
  assert.ok(modeRejected('Invalid value for --mode'));
  assert.ok(modeRejected('warning: --mode plan has no effect while slash command expansion is disabled.'));
  assert.ok(!modeRejected('Unknown model.'));
  assert.ok(!modeRejected('ready'));
});

test('read native conversation IDs and titles in both CLI layouts', () => {
  for (const status of [true, false]) {
    const rows = parseSessions([
      'ID  SIZE  MODIFIED  ' + (status ? 'STATUS  ' : '') + 'TITLE',
      sessionId + '  1.0 KB  2026-03-15 12:45  ' + (status ? 'idle  ' : '') + 'Example title',
    ].join('\n'));
    assert.equal(rows[0].sessionId, sessionId);
    assert.equal(rows[0].title, 'Example title');
    assert.ok(Number.isFinite(Date.parse(rows[0].updatedAt)));
  }
  assert.deepEqual(parseSessions('No saved conversations.'), []);
  assert.throws(() => parseSessions('Unrecognized output'), /Unrecognized/);
});
