import { analyzeQueryIntent } from './context-intent';
import {
  GoalsContextSource,
  LearningSessionsContextSource,
  ProgressSummaryContextSource,
  RoadmapStructureContextSource,
} from './context-sources';
import {
  ContextSourceProvider,
  ContextSourceResult,
  LearningContextRequest,
  LearningContextResult,
} from './context-types';

export type {
  ContextSourceProvider,
  ContextSourceRequest,
  ContextSourceResult,
  LearningContextRequest,
  LearningContextResult,
} from './context-types';

const DEFAULT_MAX_CONTEXT_CHARS = 2500;

function getMaxContextCharsFromEnv(): number {
  const raw = process.env.AI_CHAT_MAX_CONTEXT_CHARS;
  if (!raw) return DEFAULT_MAX_CONTEXT_CHARS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_CONTEXT_CHARS;
}

/**
 * Modular builder for assembling user-scoped Proodos learning context.
 * Runs context sources in parallel, respects priority and character budgets,
 * and distinguishes genuinely empty data from source query failures.
 */
export class LearningContextBuilder {
  private readonly sources: ContextSourceProvider[];

  constructor(sources?: ContextSourceProvider[]) {
    this.sources = sources ?? [
      new RoadmapStructureContextSource(),
      new ProgressSummaryContextSource(),
      new GoalsContextSource(),
      new LearningSessionsContextSource(),
    ];
  }

  async buildContext(req: LearningContextRequest): Promise<LearningContextResult> {
    const intent = analyzeQueryIntent(req.query);
    const configuredMax = getMaxContextCharsFromEnv();
    const maxChars =
      req.maxContextChars !== undefined
        ? Math.max(0, Math.min(req.maxContextChars, configuredMax))
        : configuredMax;

    const results: ContextSourceResult[] = await Promise.all(
      this.sources.map(async (source) => {
        try {
          return await source.fetchContext({ ...req, intent });
        } catch (error) {
          console.error(
            `[LearningContextBuilder] Unexpected error in "${source.name}":`,
            error instanceof Error ? error.message : 'Unknown error'
          );
          return {
            sourceName: source.name,
            status: 'ERROR' as const,
            priority: 0,
            text: null,
          };
        }
      })
    );

    const unavailableSources = results
      .filter((r) => r.status === 'ERROR')
      .map((r) => r.sourceName);

    const prioritizedSections = results
      .filter((r) => r.status !== 'ERROR' && r.text && r.text.trim().length > 0)
      .sort((a, b) => b.priority - a.priority);

    const selectedParts: string[] = [];
    let usedChars = 0;

    let availabilityNote = '';
    if (unavailableSources.length > 0) {
      availabilityNote = `[Context Availability Note]\nSome learning data is temporarily unavailable (${unavailableSources.join(', ')}). Do not assume the user has no data in those areas.`;
    }

    const scopeLabel = req.roadmapId ? 'Selected Roadmap' : 'General Study (All Active Roadmaps)';
    const referenceDate = new Date().toISOString().slice(0, 10);
    const metadataHeader = `[Context Metadata]\nReference Date: ${referenceDate} | Scope: ${scopeLabel}`;

    const reservedForNote = availabilityNote ? availabilityNote.length + 2 : 0;
    const includeMetadata = maxChars >= reservedForNote + metadataHeader.length + 100;
    const reservedForMetadata = includeMetadata ? metadataHeader.length + 2 : 0;
    const sectionBudget = Math.max(0, maxChars - reservedForNote - reservedForMetadata);

    if (includeMetadata) {
      selectedParts.push(metadataHeader);
    }

    for (const section of prioritizedSections) {
      const text = section.text!.trim();
      const separatorLen = selectedParts.length > 0 ? 2 : 0;

      if (usedChars + separatorLen + text.length <= sectionBudget) {
        selectedParts.push(text);
        usedChars += separatorLen + text.length;
      } else {
        const remaining = sectionBudget - usedChars - separatorLen;
        const truncationSuffix = '... [truncated]';
        if (remaining > 80) {
          selectedParts.push(
            `${text.slice(0, remaining - truncationSuffix.length).trimEnd()}${truncationSuffix}`
          );
          usedChars += separatorLen + remaining;
        }
        break;
      }
    }

    if (availabilityNote && maxChars >= availabilityNote.length) {
      selectedParts.push(availabilityNote);
    }

    return {
      roadmapId: req.roadmapId ?? null,
      contextText: selectedParts.join('\n\n'),
      unavailableSources,
      intent,
    };
  }
}
