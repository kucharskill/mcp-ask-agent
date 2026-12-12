import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { modeError, type AgentAdapter, type Answer, type PermissionMode, type Prompt, type Session, type Status } from './adapter.js';
import { runCli } from './cli.js';

const nativeId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

function findAgy(): string {
  const configured = process.env.AGY_CLI_PATH;
  if (configured) {
    if (!isAbsolute(configured)) throw new Error('AGY_CLI_PATH must be an absolute path.');
    return configured;
  }
  const windows = process.platform === 'win32';
  const name = windows ? 'agy.exe' : 'agy';
  const dirs = (process.env.PATH ?? '').split(delimiter);
  if (windows) dirs.unshift(join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agy', 'bin'));
  const file = dirs.filter(isAbsolute).map(dir => join(dir, name)).find(path => existsSync(path));
  if (!file) throw new Error('Install Antigravity CLI or set AGY_CLI_PATH.');
  return file;
}

export function parseSessions(output: string): Session[] {
  const lines = output.split(/\r?\n/);
  const header = lines.find(line => /^\s*ID\s+SIZE\s+MODIFIED\s+(?:STATUS\s+)?TITLE\s*$/i.test(line));
  if (!header) {
    if (/^(?:No (?:saved )?conversations\b|Saved conversations:\s*0\b)/im.test(output)) return [];
    throw new Error('Unrecognized Antigravity session list. Check the CLI version.');
  }
  const rows: Session[] = [];
  for (const line of lines) {
    if (!/^\s*[a-f\d-]{36}\s+/i.test(line)) continue;
    const match = /^\s*(\S+)\s+.+?\s+(\d{4}-\d\d-\d\d) (\d\d:\d\d(?::\d\d)?)\s*(.*)$/.exec(line);
    if (!match || !nativeId.test(match[1]!)) throw new Error('Invalid Antigravity session row.');
    const modified = new Date(match[2] + 'T' + match[3]);
    if (Number.isNaN(modified.getTime())) throw new Error('Invalid Antigravity session date.');
    const title = /STATUS/i.test(header) ? match[4]!.replace(/^(active|idle)\b\s*/i, '') : match[4]!;
    rows.push({ sessionId: match[1]!, title, updatedAt: modified.toISOString() });
  }
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function agyArgs({ message, sessionId, permissionMode = 'plan', model }: Prompt): string[] {
  if (sessionId && !nativeId.test(sessionId)) throw new Error('Expected a native Antigravity sessionId.');
  if (model?.startsWith('-')) throw new Error('Invalid model.');
  const bypass = permissionMode === 'bypassPermissions';
  const mode = executionMode(permissionMode);
  // agy implements plan by expanding /plan. Disabling slash expansion disables that mode too.
  if (mode === 'plan' && message.trimStart().startsWith('/')) {
    throw new Error('Start the Antigravity plan prompt with plain text, not a slash command.');
  }
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json',
    '--sandbox', '--mode', mode];
  if (mode !== 'plan') args.push('--disable-slash-commands');
  if (bypass) args.push('--dangerously-skip-permissions');
  else {
    const restrictions = mode === 'plan' ? {
      permissions: { deny: ['write_file(*)', 'command(*)', 'mcp(*)', 'execute_url(*)'] },
    } : {};
    args.push('--settings', JSON.stringify({ toolPermission: 'request-review', ...restrictions }));
  }
  if (model) args.push('--model', model);
  if (sessionId) args.push('--conversation', sessionId);
  return args;
}

function executionMode(mode: PermissionMode) {
  return mode === 'acceptEdits' || mode === 'bypassPermissions' ? 'accept-edits' : mode;
}

export function modeRejected(diagnostic: string) {
  return diagnostic.split(/\r?\n/).some(line =>
    /fall(?:ing)? back to (?:the )?default mode/i.test(line) ||
    (/\bmode\b|skip-permissions/i.test(line) &&
      /unavailable|not (?:available|supported|allowed)|disabled|unsupported|default mode|fall(?:ing)? back|has no effect|invalid|unknown/i.test(line)));
}

type AgyEvent = {
  event?: string;
  conversation_id?: string;
  init?: { permission_mode?: string; agent_mode?: string };
  result?: { conversation_id?: string; status?: string; response?: string };
};

export function checkInit(event: AgyEvent, mode: PermissionMode, sessionId?: string) {
  const policy = mode === 'bypassPermissions' ? 'always-proceed' : 'request-review';
  const expected = executionMode(mode);
  if (event.init?.permission_mode !== policy ||
      (event.init.agent_mode !== undefined && event.init.agent_mode !== expected)) {
    throw modeError('Antigravity', mode);
  }
  if (!event.conversation_id || !nativeId.test(event.conversation_id) ||
      (sessionId && event.conversation_id !== sessionId)) {
    throw new Error('Antigravity did not confirm the requested session.');
  }
  return event.conversation_id;
}

function ask(file: string, input: Prompt, signal: AbortSignal): Promise<Answer> {
  const mode = input.permissionMode ?? 'plan';
  const args = agyArgs(input);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: input.workFolder, windowsHide: true, stdio: 'pipe' });
    const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let sessionId: string | undefined;
    let answer: Answer | undefined;
    let failure: Error | undefined;
    let diagnostics = '';
    const stop = (error: Error) => {
      failure ??= error;
      if (!child.killed) child.kill();
    };
    const cancel = () => stop(new Error('Antigravity request cancelled.'));
    const timer = setTimeout(() => stop(new Error('Antigravity timed out.')), 3_600_000);
    const startup = setTimeout(() => stop(new Error('Antigravity failed to initialize. Check login and CLI version.')), 60_000);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', () => stop(new Error('Could not start Antigravity. Check AGY_CLI_PATH.')));
    child.stdin.on('error', () => stop(new Error('Antigravity closed the input stream.')));
    child.stderr.setEncoding('utf8').on('data', chunk => {
      diagnostics = (diagnostics + chunk).slice(-4096);
      if (modeRejected(diagnostics)) stop(modeError('Antigravity', mode));
    });
    output.on('line', line => {
      if (!line.trim() || failure) return;
      let event: AgyEvent;
      try { event = JSON.parse(line); } catch {
        stop(new Error('Invalid Antigravity stream. Check the CLI version.'));
        return;
      }
      if (!event || typeof event !== 'object') return stop(new Error('Invalid Antigravity event.'));
      if (event.event === 'init' && !sessionId) {
        clearTimeout(startup);
        try { sessionId = checkInit(event, mode, input.sessionId); }
        catch (error) { return stop(error as Error); }
        // Keep prompts out of process arguments. Send one turn per process.
        child.stdin.end(JSON.stringify({ event: 'user', message: { content: input.message } }) + '\n');
      } else if (event.event === 'result') {
        const value = event.result;
        if (!sessionId || value?.conversation_id !== sessionId || value.status !== 'SUCCESS' ||
            typeof value.response !== 'string' || !value.response.trim()) {
          return stop(new Error('Antigravity did not confirm a successful response for this session.'));
        }
        answer = { sessionId, answer: value.response };
      } else if (event.event === 'error') {
        stop(new Error('Antigravity request failed. Check status, model and sessionId.'));
      }
    });
    child.once('close', code => {
      clearTimeout(startup);
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (failure) return reject(failure);
      if (code !== 0 || !answer) {
        return reject(new Error('Antigravity request failed. Check status, CLI version, model and permissionMode "' + mode + '".'));
      }
      resolve(answer);
    });
  });
}

export class AntigravityAdapter implements AgentAdapter {
  async status(signal: AbortSignal): Promise<Status> {
    try {
      const file = findAgy();
      const version = await runCli(file, ['--version'], signal);
      if (version.code !== 0 || !version.stdout.trim()) throw new Error('CLI unavailable.');
      const auth = await runCli(file, ['login', '--status'], signal).catch(() => undefined);
      signal.throwIfAborted();
      return {
        available: true, version: version.stdout.trim().match(/\b\d+\.\d+\.\d+\b/)?.[0] ?? null,
        loggedIn: auth?.code === 0 ? true : auth?.code === 1 ? false : null,
      };
    } catch {
      signal.throwIfAborted();
      return { available: false, version: null, loggedIn: null };
    }
  }

  async login(signal: AbortSignal): Promise<Status> {
    const { code } = await runCli(findAgy(), ['login'], signal);
    if (code !== 0) throw new Error('Antigravity sign-in failed or was cancelled.');
    const status = await this.status(signal);
    if (!status.loggedIn) throw new Error('Unable to verify Antigravity sign-in.');
    return status;
  }

  async sessions(workFolder: string | undefined, signal: AbortSignal) {
    if (workFolder) throw new Error('Antigravity does not expose workFolder for saved sessions. Omit the filter.');
    const result = await runCli(findAgy(), ['conversations', 'list', '--limit', '0'], signal);
    if (result.code !== 0) throw new Error('Cannot list Antigravity sessions. Check the CLI version.');
    return parseSessions(result.stdout);
  }

  async prompt(input: Prompt, signal: AbortSignal) {
    if (input.sessionId) {
      if (!nativeId.test(input.sessionId)) throw new Error('Expected a native Antigravity sessionId.');
      const rows = await this.sessions(undefined, signal);
      if (!rows.some(row => row.sessionId === input.sessionId)) throw new Error('Antigravity session not found.');
    }
    return ask(findAgy(), input, signal);
  }
}
