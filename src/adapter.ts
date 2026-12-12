export const permissionModes = ['plan', 'acceptEdits', 'auto', 'bypassPermissions'] as const;
export type PermissionMode = typeof permissionModes[number];

export function modeError(agent: string, mode: PermissionMode) {
  return new Error(`${agent} could not confirm permissionMode "${mode}". Check the CLI version, account, model and policy. No other mode was requested.`);
}

export type Status = {
  available: boolean;
  version: string | null;
  loggedIn: boolean | null;
};

export type Session = {
  sessionId: string;
  title: string;
  updatedAt: string;
  workFolder?: string;
};

export type Prompt = {
  message: string;
  permissionMode?: PermissionMode;
  sessionId?: string;
  model?: string;
  workFolder?: string;
};

export type Answer = {
  sessionId: string;
  answer: string;
  model?: string;
};

export interface AgentAdapter {
  status(signal: AbortSignal): Promise<Status>;
  login(signal: AbortSignal): Promise<Status>;
  sessions(workFolder: string | undefined, signal: AbortSignal): Promise<Session[]>;
  prompt(input: Prompt, signal: AbortSignal): Promise<Answer>;
}
