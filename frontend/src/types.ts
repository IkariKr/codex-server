export type ThreadActiveFlag = 'waitingOnApproval' | 'waitingOnUserInput' | (string & {});

export type ThreadStatus =
  | { type: 'notLoaded' }
  | { type: 'idle' }
  | { type: 'active'; activeFlags?: ThreadActiveFlag[] }
  | { type: 'systemError' };

export interface ThreadSummary {
  attachedToThreadId?: string | null;
  historyMode?: 'legacy' | 'paginated';
  section?: { id: string; name: string } | null;
  agentNickname?: string | null;
  id: string;
  preview: string;
  name?: string | null;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  status: ThreadStatus;
  source?: unknown;
  modelProvider?: string;
  cliVersion?: string;
  turns?: TurnRecord[];
}

export interface TurnRecord {
  observedAtMs?: number;
  startedAt?: number | null;
  completedAt?: number | null;
  durationMs?: number | null;
  id: string;
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress';
  error?: { message?: string } | null;
  items: ThreadItem[];
}

export type UserInputPart =
  | { type: 'text'; text: string; text_elements?: unknown[] }
  | { type: 'skill'; name: string; path: string }
  | { type: 'localImage'; path: string }
  | { type: 'image'; url: string };

export interface ThreadItem {
  id: string;
  type: string;
  // subAgentActivity and collabAgentToolCall
  kind?: string;
  startedAtMs?: number | null;
  completedAtMs?: number | null;
  agentThreadId?: string;
  agentPath?: string;
  agentNickname?: string | null;
  receiverThreadIds?: string[];
  agentsStates?: Record<string, { status: string; message?: string | null }>;
  message?: string | null;
  // userMessage
  content?: UserInputPart[];
  phase?: string | null;
  delivery?: string | null;
  questions?: { title: string; options?: string[] | null }[] | null;
  // agentMessage / plan / reasoning
  text?: string;
  summary?: string[];
  // commandExecution
  command?: string;
  cwd?: string;
  status?: string;
  aggregatedOutput?: string | null;
  exitCode?: number | null;
  durationMs?: number | null;
  // fileChange
  changes?: Array<{ path?: string; kind?: { type?: string } | string; diff?: string }>;
  // mcpToolCall / dynamicToolCall
  server?: string;
  tool?: string;
  arguments?: unknown;
  result?: unknown;
  error?: { message?: string } | null;
  // webSearch
  query?: string;
}

export interface ModelInfo {
  id: string;
  model: string;
  displayName: string;
  description?: string;
  isDefault?: boolean;
  serviceTiers?: Array<{ id: string; name?: string; description?: string }>;
  additionalSpeedTiers?: string[];
  defaultServiceTier?: string | null;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: Array<{ reasoningEffort: string; description?: string }>;
}

export interface ServerStatus {
  deviceName?: string;
  connected: boolean;
  epoch?: number;
  upstreamUrl: string;
  lastError?: string;
  clientCount: number;
  pendingApprovals: number;
}

export interface PendingServerRequest {
  key: string;
  epoch?: number;
  id: unknown;
  method: string;
  params: Record<string, unknown>;
}

export interface ToolRequestUserInputOption {
  label: string;
  description?: string;
}

export interface ToolRequestUserInputQuestion {
  id: string;
  header?: string;
  question: string;
  isOther?: boolean;
  isSecret?: boolean;
  options?: ToolRequestUserInputOption[] | null;
}

export interface ToolRequestUserInputParams {
  threadId?: string;
  turnId?: string;
  itemId?: string;
  questions: ToolRequestUserInputQuestion[];
}

export interface ToolRequestUserInputResponse {
  answers: Record<string, { answers: string[] }>;
}

export interface UploadedAttachment {
  id: string;
  filename: string;
  path: string;
  url: string;
  size: number;
  isImage: boolean;
}
