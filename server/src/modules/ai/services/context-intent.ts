import { QueryIntent } from './context-types';

const ROADMAP_WORDS = new Set([
  'roadmap',
  'roadmaps',
  'skill',
  'skills',
  'category',
  'categories',
  'topic',
  'topics',
  'curriculum',
  'syllabus',
  'learn',
  'learning',
  'next',
  'study',
  'studying',
  'recommend',
  'recommended',
  'plan',
  'path',
]);

const PROGRESS_WORDS = new Set([
  'progress',
  'streak',
  'streaks',
  'consistent',
  'consistency',
  'hours',
  'minutes',
  'time',
  'stats',
  'statistics',
  'summary',
  'today',
  'week',
  'weekly',
  'month',
  'monthly',
  'behind',
  'ahead',
  'completed',
  'completion',
  'pace',
  'done',
  'finished',
  'finish',
  'remaining',
  'incomplete',
  'overdue',
]);

const GOALS_WORDS = new Set([
  'goal',
  'goals',
  'target',
  'targets',
  'deadline',
  'deadlines',
  'milestone',
  'milestones',
  'objective',
  'objectives',
  'due',
]);

const SESSION_WORDS = new Set([
  'session',
  'sessions',
  'recent',
  'history',
  'practiced',
  'practice',
  'logged',
  'log',
  'yesterday',
  'studied',
]);

const SESSION_NOTES_WORDS = new Set([
  'note',
  'notes',
  'wrote',
  'written',
  'reflection',
  'reflections',
  'takeaway',
  'takeaways',
  'journal',
]);

const SKILL_HELP_WORDS = new Set([
  'stuck',
  'explain',
  'understand',
  'break',
  'breakdown',
  'exercise',
  'exercises',
  'practice',
  'prerequisite',
  'prerequisites',
  'resource',
  'resources',
  'tutorial',
  'docs',
  'documentation',
  'link',
  'links',
  'url',
  'difficult',
  'hard',
  'confused',
  'overwhelmed',
  'task',
  'tasks',
  'project',
  'projects',
  'quiz',
]);

const PLANNING_WORDS = new Set([
  'realistic',
  'schedule',
  'achievable',
  'pace',
  'target',
  'deadline',
  'deadlines',
  'adjust',
  'change',
  'enough',
  'feasible',
  'feasibility',
  'timeline',
]);

/**
 * Normalizes a user query into lowercase alphanumeric whole-word tokens
 * to avoid accidental substring matches.
 */
export function tokenizeQuery(query?: string): string[] {
  if (!query) return [];
  const normalized = query.toLowerCase().trim();
  if (!normalized) return [];
  return normalized.match(/\b[a-z0-9]+\b/g) ?? [];
}

/**
 * Analyzes user query intent deterministically without extra LLM calls.
 * Supports multiple simultaneous intents and falls back to compact baseline when ambiguous.
 */
export function analyzeQueryIntent(query?: string): QueryIntent {
  const tokens = tokenizeQuery(query);
  const tokenSet = new Set(tokens);

  const hasAny = (vocab: Set<string>) => {
    for (const word of vocab) {
      if (tokenSet.has(word)) return true;
    }
    return false;
  };

  const roadmap = hasAny(ROADMAP_WORDS);
  const progress = hasAny(PROGRESS_WORDS);
  const goals = hasAny(GOALS_WORDS);
  const sessions = hasAny(SESSION_WORDS);
  const includeSessionNotes = hasAny(SESSION_NOTES_WORDS);
  const skillHelp = hasAny(SKILL_HELP_WORDS);
  const planning = hasAny(PLANNING_WORDS);

  const isAmbiguous =
    !roadmap &&
    !progress &&
    !goals &&
    !sessions &&
    !includeSessionNotes &&
    !skillHelp &&
    !planning;

  return {
    roadmap,
    progress,
    goals,
    sessions: sessions || includeSessionNotes,
    includeSessionNotes,
    skillHelp,
    planning,
    isAmbiguous,
    tokens,
  };
}
