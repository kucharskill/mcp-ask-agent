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
  sessions(workFolder?: string): Promise<Session[]>;
  prompt(input: Prompt, signal: AbortSignal): Promise<Answer>;
}
