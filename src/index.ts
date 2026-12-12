#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createRequire } from 'node:module';
import { ClaudeAdapter } from './claude.js';
import { AntigravityAdapter } from './antigravity.js';
import type { AgentAdapter } from './adapter.js';
import { createServer } from './server.js';

const { name, version } = createRequire(import.meta.url)('../../package.json');
const args = process.argv.slice(2);
if (args.length === 0) {
  const server = createServer(new Map<string, AgentAdapter>([
    ['claude', new ClaudeAdapter()],
    ['antigravity', new AntigravityAdapter()],
  ]));
  process.stdin.once('end', () => void server.close());
  await server.connect(new StdioServerTransport());
} else if (args.length === 1 && ['--version', '-v'].includes(args[0]!)) {
  console.log(version);
} else if (args.length === 1 && ['--help', '-h'].includes(args[0]!)) {
  console.log(`Usage: ${name} [--version | --help]
Start the MCP server over stdio with no arguments.
Tools: status, login, sessions, prompt.
Agents: claude (default), antigravity. Set CLAUDE_CLI_PATH or AGY_CLI_PATH to override discovery.
Each prompt defaults to plan. Other modes can edit files or run commands.`);
} else {
  console.error(`Unknown option. Run ${name} --help.`);
  process.exitCode = 2;
}
