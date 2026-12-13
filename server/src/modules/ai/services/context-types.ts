export interface QueryIntent {
  roadmap: boolean;
  progress: boolean;
  goals: boolean;
  sessions: boolean;
  includeSessionNotes: boolean;
  skillHelp: boolean;
  planning: boolean;
  isAmbiguous: boolean;
  tokens: string[];
}

export interface LearningContextRequest {
  userId: string;
  roadmapId?: string | null;
  query?: string;
  maxContextChars?: number;
}

export interface ContextSourceRequest extends LearningContextRequest {
  intent: QueryIntent;
}

export type ContextSourceStatus = 'OK' | 'EMPTY' | 'ERROR';

export interface ContextSourceResult {
  sourceName: string;
  status: ContextSourceStatus;
  priority: number;
  text: string | null;
  errorMessage?: string;
}

export interface LearningContextResult {
  roadmapId: string | null;
  contextText: string;
  unavailableSources: string[];
  intent: QueryIntent;
}

export interface ContextSourceProvider {
  readonly name: string;
  fetchContext(req: ContextSourceRequest): Promise<ContextSourceResult>;
}
