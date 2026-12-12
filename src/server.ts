import { stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { permissionModes, type AgentAdapter } from './adapter.js';

const { name, version } = createRequire(import.meta.url)('../../package.json');
const key = z.string().min(1).refine(value => value.trim() === value && !value.includes('\0'));
const folder = key.refine(isAbsolute, 'Use an absolute directory path.').optional();
const status = z.strictObject({
  available: z.boolean(),
  version: z.string().nullable(),
  loggedIn: z.boolean().nullable(),
});
const session = z.strictObject({
  sessionId: key, title: z.string(), updatedAt: z.iso.datetime(), workFolder: z.string().optional(),
});

async function checkFolder(path?: string) {
  if (path && !(await stat(path).catch(() => undefined))?.isDirectory()) {
    throw new Error('workFolder must point to an existing directory.');
  }
}

function result(value: Record<string, unknown>) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value };
}

export function createServer(adapters: ReadonlyMap<string, AgentAdapter>) {
  const names = [...adapters.keys()];
  if (!names.length) throw new Error('No agent configured.');
  const agent = z.enum(names).default(names[0]!);
  const select = (name: string) => {
    const adapter = adapters.get(name);
    if (!adapter) throw new Error('Unknown agent.');
    return adapter;
  };
  const server = new McpServer(
    { name, version },
    { instructions: 'Omit sessionId to start fresh. Resume with the same agent and native sessionId from prompt or sessions. Never invent IDs. Permissions reset to plan on every call. Only request higher permissions with explicit user authorization.' },
  );
  server.registerTool('status', {
    description: 'Check the selected agent CLI, version and sign-in state. Null means unknown.',
    inputSchema: z.strictObject({ agent }), outputSchema: status,
    annotations: { readOnlyHint: true },
  }, async ({ agent }, { signal }) => result(await select(agent).status(signal)));

  server.registerTool('login', {
    description: 'Run the installed CLI sign-in command. Only call at the user’s request. Wait for the user to finish in their browser. May switch accounts.',
    inputSchema: z.strictObject({ agent }), outputSchema: status,
    annotations: { readOnlyHint: false, idempotentHint: false },
  }, async ({ agent }, { signal }) => result(await select(agent).login(signal)));

  server.registerTool('sessions', {
    description: 'List saved conversations with native IDs. Filtering by workFolder is available for Claude only.',
    inputSchema: z.strictObject({ agent, workFolder: folder }),
    outputSchema: z.strictObject({ sessions: z.array(session) }),
    annotations: { readOnlyHint: true },
  }, async ({ agent, workFolder }, { signal }) => {
    await checkFolder(workFolder);
    return result({ sessions: await select(agent).sessions(workFolder, signal) });
  });

  server.registerTool('prompt', {
    description: 'Ask the selected agent. Omit sessionId to start fresh. Pass a returned ID only to resume it. Non-plan modes can change files or run commands. The optional output model is confirmed by the reply.',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: z.strictObject({
      agent, message: z.string().refine(value => value.trim().length > 0 && !value.includes('\0'), 'Message cannot be blank or contain NUL.'),
      permissionMode: z.enum(permissionModes).default('plan').describe(
        'This call only. plan: analysis. acceptEdits: approve edits. auto: provider evaluates actions. bypassPermissions: skip standard prompts, including for commands. Provider policies still apply.'),
      sessionId: key.optional().describe('Native ID from prompt or sessions. Omit for a new conversation.'),
      model: key.optional().describe('Override the conversation or provider default for this request.'),
      workFolder: folder,
    }),
    outputSchema: z.strictObject({ sessionId: key, answer: z.string(), model: key.optional() }),
  }, async ({ agent, ...input }, { signal }) => {
    await checkFolder(input.workFolder);
    return result(await select(agent).prompt(input, signal));
  });
  return server;
}
