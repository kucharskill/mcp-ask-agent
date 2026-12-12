import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import * as sdk from '@anthropic-ai/claude-agent-sdk';
import type { Options, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import { modeError, type AgentAdapter, type Answer, type PermissionMode, type Prompt, type Session } from './adapter.js';
import { ClaudeCli } from './cli.js';

export function claudePermissions(mode: PermissionMode = 'plan'): Options {
  return {
    permissionMode: mode,
    tools: mode === 'plan' ? [] : { type: 'preset', preset: 'claude_code' },
    ...(mode === 'bypassPermissions' && { allowDangerouslySkipPermissions: true }),
  };
}

function replyModel(message: unknown): string | undefined {
  if (!message || typeof message !== 'object' || !('model' in message)) return;
  const model = message.model;
  if (typeof model === 'string' && model && !model.startsWith('-') &&
      !model.startsWith('<') && !/\s|\0/.test(model) && model !== 'unknown') return model;
}

export class ClaudeAdapter implements AgentAdapter {
  private readonly cli = new ClaudeCli();

  status(signal: AbortSignal) { return this.cli.status(signal); }
  login(signal: AbortSignal) { return this.cli.login(signal); }

  async sessions(workFolder?: string): Promise<Session[]> {
    const rows = await sdk.listSessions({ dir: workFolder, includeWorktrees: false });
    return rows.map(({ sessionId, summary, lastModified, cwd }) => ({
      sessionId, title: summary, updatedAt: new Date(lastModified).toISOString(),
      ...(cwd && { workFolder: cwd }),
    }));
  }

  private async options({ sessionId, workFolder, model, permissionMode }: Prompt): Promise<Options> {
    if (model?.startsWith('-')) throw new Error('Invalid model.');
    if (sessionId) {
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(sessionId)) {
        throw new Error('Expected a native sessionId from prompt or sessions.');
      }
      const info = await sdk.getSessionInfo(sessionId, { dir: workFolder });
      if (!info) throw new Error('Session not found. Check sessionId and workFolder.');
      workFolder ??= info.cwd;
      if (workFolder && (!isAbsolute(workFolder) || !(await stat(workFolder).catch(() => undefined))?.isDirectory())) {
        throw new Error('The saved session directory is unavailable.');
      }
      if (!model) {
        const messages = await sdk.getSessionMessages(sessionId, { dir: workFolder });
        for (const entry of messages.reverse()) {
          if (entry.type === 'assistant' && !entry.parent_tool_use_id && !entry.parent_agent_id) {
            model = replyModel(entry.message);
            if (model) break;
          }
        }
      }
    }
    return {
      pathToClaudeCodeExecutable: this.cli.file,
      cwd: workFolder ?? process.cwd(),
      ...(sessionId && { resume: sessionId }),
      ...(model && { model }),
      persistSession: true,
      ...claudePermissions(permissionMode),
      skills: [], settingSources: [],
      settings: { disableAllHooks: true, autoMemoryEnabled: false },
      strictMcpConfig: true, mcpServers: {},
      extraArgs: { 'disable-slash-commands': null },
    };
  }

  async prompt(input: Prompt, signal: AbortSignal): Promise<Answer> {
    const options = await this.options(input);
    signal.throwIfAborted();
    const abortController = new AbortController();
    const cancel = () => abortController.abort();
    signal.addEventListener('abort', cancel, { once: true });
    let model: string | undefined;
    let result: SDKResultMessage | undefined;
    let failure: string | undefined;
    const mode = input.permissionMode ?? 'plan';
    const gate = Promise.withResolvers<boolean>();
    async function* messages(): AsyncGenerator<sdk.SDKUserMessage> {
      if (await gate.promise) {
        yield { type: 'user', message: { role: 'user', content: input.message }, parent_tool_use_id: null };
      }
    }
    let events: sdk.Query | undefined;
    let confirmed = false;
    const unsupported = modeError('Claude Code', mode);
    try {
      events = sdk.query({ prompt: messages(), options: { ...options, abortController } });
      await events.initializationResult();
      // Check the requested mode on the new process before sending even a resumed turn.
      await events.setPermissionMode(mode).catch(() => { throw unsupported; });
      signal.throwIfAborted();
      gate.resolve(true);
      for await (const event of events) {
        if (event.type === 'system' && (event.subtype === 'init' || event.subtype === 'status')) {
          if (event.permissionMode !== undefined && event.permissionMode !== mode) throw unsupported;
          if (event.subtype === 'init') confirmed = event.permissionMode === mode;
        }
        if (event.type === 'assistant' && !event.parent_tool_use_id) {
          failure = event.error;
          model = event.error ? undefined : replyModel(event.message);
        }
        if (event.type === 'result') result = event;
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error === unsupported || /permission.?mode|auto mode|bypassPermissions/i.test(String(error))) throw unsupported;
      if (!result) throw new Error(`Claude Code request failed. Check status, model and permissionMode "${mode}".`);
    } finally {
      gate.resolve(false);
      events?.close();
      signal.removeEventListener('abort', cancel);
    }
    signal.throwIfAborted();
    if (!confirmed) throw unsupported;
    if (!result || result.subtype !== 'success' || result.is_error || failure) {
      const reason = failure ?? (result?.subtype === 'success' ? 'provider error' : result?.subtype);
      throw new Error('Agent request failed: ' + (reason ?? 'missing result'));
    }
    if (!result.session_id || (input.sessionId && result.session_id !== input.sessionId)) {
      throw new Error('The agent did not confirm the requested session.');
    }
    return { answer: result.result, sessionId: result.session_id, ...(model && { model }) };
  }
}
