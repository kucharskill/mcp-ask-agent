import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
export const archive = resolve(root, 'dist', pkg.name + '-' + pkg.version + '.tgz');
export const liveFolder = resolve(root, '.tmp/live');

export async function connect(environment = {}) {
  const cwd = resolve(root, '.tmp/client');
  await mkdir(cwd, { recursive: true });
  // npm may reuse a previous local build with the same version and filename.
  const hash = createHash('sha256').update(readFileSync(archive)).digest('hex').slice(0, 12);
  const client = new Client({ name: 'ask-agent-check', version: '1' });
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['-y', '--prefer-online', '--omit=optional', 'file:' + archive.replaceAll('\\', '/')],
    cwd,
    env: { ...process.env, ...environment, npm_config_cache: resolve(root, '.tmp/npx-' + hash) },
  });
  try {
    await client.connect(transport, { timeout: 180_000 });
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}
