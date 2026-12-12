import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import type { Status } from './adapter.js';

export function findClaude(): string {
  const configured = process.env.CLAUDE_CLI_PATH || process.env.CLAUDE_CLI_NAME;
  if (configured) return configured;
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const dirs = [join(homedir(), '.local', 'bin'), ...(process.env.PATH ?? '').split(delimiter)];
  return dirs.filter(isAbsolute).map(dir => join(dir, name)).find(path => existsSync(path)) ?? name;
}

// CLI output can contain account details or a one-time URL. Never forward it to MCP.
export function runCli(file: string, args: string[], signal: AbortSignal) {
  return new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    signal.throwIfAborted();
    const child = execFile(file, args, {
      windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
      timeout: args.at(-1) === 'login' ? 300_000 : 15_000,
    }, (error, stdout) => {
      signal.removeEventListener('abort', cancel);
      if (signal.aborted || (error && typeof error.code !== 'number')) {
        reject(new Error(signal.aborted ? 'Request cancelled.' : 'Agent CLI unavailable or timed out.'));
        return;
      }
      resolve({ code: Number(error?.code ?? 0), stdout });
    });
    const cancel = () => child.kill();
    signal.addEventListener('abort', cancel, { once: true });
    child.stdin?.end();
  });
}

export class ClaudeCli {
  readonly file = findClaude();

  async status(signal: AbortSignal): Promise<Status> {
    const version = await runCli(this.file, ['--version'], signal).catch(() => undefined);
    signal.throwIfAborted();
    if (!version || version.code !== 0 || !version.stdout.trim()) {
      return { available: false, version: null, loggedIn: null };
    }
    const value = version.stdout.trim().split(/\s+/)[0]!;
    let loggedIn: boolean | null = null;
    try {
      const auth = await runCli(this.file, ['auth', 'status', '--json'], signal);
      const data: unknown = JSON.parse(auth.stdout);
      if (data && typeof data === 'object' && 'loggedIn' in data &&
          typeof data.loggedIn === 'boolean' && auth.code === (data.loggedIn ? 0 : 1)) {
        loggedIn = data.loggedIn;
      }
    } catch {
      signal.throwIfAborted();
    }
    return { available: true, version: value, loggedIn };
  }

  async login(signal: AbortSignal): Promise<Status> {
    const { code } = await runCli(this.file, ['auth', 'login'], signal);
    if (code !== 0) throw new Error('Browser sign-in failed or was cancelled.');
    const state = await this.status(signal);
    if (!state.loggedIn) throw new Error('Unable to verify sign-in. Check status.');
    return state;
  }
}
