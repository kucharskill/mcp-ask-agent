#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createRequire } from 'node:module';
import { ClaudeAdapter } from './claude.js';
import { createServer } from './server.js';

const { name, version } = createRequire(import.meta.url)('../../package.json');
const args = process.argv.slice(2);
if (args.length === 0) {
  const server = createServer(new Map([['claude', new ClaudeAdapter()]]));
  process.stdin.once('end', () => void server.close());
  await server.connect(new StdioServerTransport());
} else if (args.length === 1 && ['--version', '-v'].includes(args[0]!)) {
  console.log(version);
} else if (args.length === 1 && ['--help', '-h'].includes(args[0]!)) {
  console.log(`Usage: ${name} [--version | --help]
Start the MCP server over stdio with no arguments.
Tools: status, login, sessions, prompt.
Set CLAUDE_CLI_PATH if Claude Code is not on PATH or in ~/.local/bin.`);
} else {
  console.error(`Unknown option. Run ${name} --help.`);
  process.exitCode = 2;
}
