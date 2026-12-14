import { startOfDay } from 'date-fns/startOfDay';
import { endOfDay } from 'date-fns/endOfDay';
import { subDays } from 'date-fns/subDays';
import { format } from 'date-fns/format';
import prisma from '../../../lib/prisma';
import {
  ContextSourceProvider,
  ContextSourceRequest,
  ContextSourceResult,
} from './context-types';

const MAX_SKILLS_PER_ROADMAP_SUMMARY = 25;
const MAX_SESSION_NOTE_CHARS = 120;
const MAX_SKILL_DESCRIPTION_CHARS = 160;
const MAX_SKILL_NOTE_CHARS = 120;
const MAX_FOCUS_SKILLS = 3;
const MS_PER_DAY = 86_400_000;

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getUtcDayTimestamp(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

const QUERY_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'can', 'do', 'for', 'how', 'i', 'in', 'is', 'it',
  'me', 'my', 'next', 'of', 'on', 'or', 'should', 'skill', 'skills', 'study',
  'the', 'this', 'to', 'what', 'with',
]);

interface DetailedSkillItem {
  title: string;
  categoryName: string;
  positionInCategory: number;
  categoryTotal: number;
  status: string;
  estimatedMinutes: number | null;
  description?: string | null;
  resourceUrl?: string | null;
  notes?: string | null;
}

function selectFocusSkills(
  allSkills: DetailedSkillItem[],
  queryTokens: string[]
): DetailedSkillItem[] {
  const meaningfulTokens = queryTokens.filter((t) => t.length >= 2 && !QUERY_STOPWORDS.has(t));

  if (meaningfulTokens.length > 0) {
    const scored = allSkills
      .map((skill) => {
        const haystack = `${skill.title} ${skill.categoryName}`.toLowerCase();
        let score = 0;
        for (const token of meaningfulTokens) {
          if (new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(haystack)) {
            score += 1;
          }
        }
        return { skill, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      return scored.slice(0, MAX_FOCUS_SKILLS).map((item) => item.skill);
    }
  }

  const inProgress = allSkills.filter((s) => s.status === 'IN_PROGRESS');
  if (inProgress.length > 0) {
    return inProgress.slice(0, MAX_FOCUS_SKILLS);
  }

  const notStarted = allSkills.filter((s) => s.status === 'NOT_STARTED');
  return notStarted.slice(0, 2);
}

function computeCalendarStreak(startedAtDates: Date[], today: Date): {
  distinctDaysLast30: number;
  currentStreak: number;
} {
  if (startedAtDates.length === 0) {
    return { distinctDaysLast30: 0, currentStreak: 0 };
  }

  const uniqueDaySet = new Set<string>();
  for (const dt of startedAtDates) {
    uniqueDaySet.add(format(new Date(dt), 'yyyy-MM-dd'));
  }

  const uniqueDays = Array.from(uniqueDaySet).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  const todayStr = format(today, 'yyyy-MM-dd');
  const yesterdayStr = format(subDays(startOfDay(today), 1), 'yyyy-MM-dd');

  let currentStreak = 0;
  if (uniqueDays[0] === todayStr || uniqueDays[0] === yesterdayStr) {
    currentStreak = 1;
    for (let i = 0; i < uniqueDays.length - 1; i++) {
      const current = new Date(`${uniqueDays[i]}T00:00:00`);
      const prev = new Date(`${uniqueDays[i + 1]}T00:00:00`);
      const diffDays = Math.round((current.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays === 1) {
        currentStreak += 1;
      } else {
        break;
      }
    }
  }

  return {
    distinctDaysLast30: uniqueDaySet.size,
    currentStreak,
  };
}

export class RoadmapStructureContextSource implements ContextSourceProvider {
  public readonly name = 'roadmaps';

  async fetchContext(req: ContextSourceRequest): Promise<ContextSourceResult> {
    const priority =
      req.roadmapId || req.intent.roadmap || req.intent.skillHelp || req.intent.planning ? 100 : 75;

    try {
      if (req.roadmapId) {
        const includeSkillNotes = req.intent.includeSessionNotes;
        const roadmap = await prisma.roadmap.findFirst({
          where: {
            id: req.roadmapId,
            userId: req.userId,
          },
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            dailyTargetMinutes: true,
            targetDate: true,
            categories: {
              orderBy: { order: 'asc' },
              select: {
                name: true,
                skills: {
                  orderBy: { order: 'asc' },
                  select: {
                    title: true,
                    status: true,
                    estimatedMinutes: true,
                    description: true,
                    resourceUrl: true,
                    ...(includeSkillNotes ? { notes: true } : {}),
                  },
                },
              },
            },
          },
        });

        if (!roadmap) {
          return { sourceName: this.name, status: 'EMPTY', priority, text: null };
        }

        const allSkills: DetailedSkillItem[] = [];
        const categorySummaries: string[] = [];

        roadmap.categories.forEach((cat, catIdx) => {
          const catTotal = cat.skills.length;
          let catCompleted = 0;
          let catInProgress = 0;

          cat.skills.forEach((skill, skillIdx) => {
            if (skill.status === 'COMPLETED') catCompleted += 1;
            else if (skill.status === 'IN_PROGRESS') catInProgress += 1;

            allSkills.push({
              title: skill.title,
              categoryName: cat.name,
              positionInCategory: skillIdx + 1,
              categoryTotal: catTotal,
              status: skill.status,
              estimatedMinutes: skill.estimatedMinutes,
              description: skill.description,
              resourceUrl: skill.resourceUrl,
              notes: includeSkillNotes && 'notes' in skill ? (skill.notes as string | null) : null,
            });
          });

          const inProgSuffix = catInProgress > 0 ? `, ${catInProgress} in progress` : '';
          categorySummaries.push(`${catIdx + 1}. ${cat.name} (${catCompleted}/${catTotal}${inProgSuffix})`);
        });

        const total = allSkills.length;
        const completedSkills = allSkills.filter((s) => s.status === 'COMPLETED');
        const completed = completedSkills.length;
        const inProgress = allSkills.filter((s) => s.status === 'IN_PROGRESS');
        const notStarted = allSkills.filter((s) => s.status === 'NOT_STARTED');
        const progressPct = total > 0 ? Math.round((completed / total) * 100) : 0;

        const lines: string[] = [
          `[Selected Roadmap: ${roadmap.title}]`,
          `Status: ${roadmap.status} | Daily target: ${roadmap.dailyTargetMinutes} min/day | Progress: ${progressPct}% (${completed}/${total} skills completed)`,
        ];

        const remainingSkills = [...inProgress, ...notStarted];
        const estimatedRemaining = remainingSkills.filter(
          (s) => typeof s.estimatedMinutes === 'number' && s.estimatedMinutes > 0
        );
        const remainingEstimatedMinutes = estimatedRemaining.reduce(
          (sum, s) => sum + (s.estimatedMinutes ?? 0),
          0
        );
        const unestimatedCount = remainingSkills.length - estimatedRemaining.length;

        if (remainingSkills.length > 0) {
          lines.push(
            `Remaining workload (estimated): ${remainingEstimatedMinutes} min across ${estimatedRemaining.length}/${remainingSkills.length} remaining skills (${unestimatedCount} without estimates)`
          );
        }

        if (roadmap.targetDate) {
          const targetDateObj = new Date(roadmap.targetDate);
          const targetDateStr = formatUtcDate(targetDateObj);
          const todayUtcMs = getUtcDayTimestamp(new Date());
          const targetUtcMs = getUtcDayTimestamp(targetDateObj);
          const daysRemaining = Math.round((targetUtcMs - todayUtcMs) / MS_PER_DAY);

          if (daysRemaining < 0) {
            lines.push(`Target date: ${targetDateStr} (overdue by ${Math.abs(daysRemaining)} day(s))`);
          } else if (daysRemaining === 0) {
            lines.push(`Target date: ${targetDateStr} (due today)`);
          } else if (remainingEstimatedMinutes > 0) {
            const requiredMinPerDay = Math.ceil(remainingEstimatedMinutes / daysRemaining);
            lines.push(
              `Target date: ${targetDateStr} (${daysRemaining} day(s) remaining) | Required pace (estimated skills): ~${requiredMinPerDay} min/day${unestimatedCount > 0 ? ' (partial estimate; excludes unestimated skills)' : ''}`
            );
          } else if (remainingSkills.length > 0) {
            lines.push(
              `Target date: ${targetDateStr} (${daysRemaining} day(s) remaining) | Remaining effort cannot be estimated (no skill time estimates)`
            );
          } else {
            lines.push(`Target date: ${targetDateStr} (${daysRemaining} day(s) remaining) | 0 remaining skills`);
          }
        } else {
          lines.push('Target date: Not set');
        }

        if (roadmap.description) {
          lines.push(`Description: ${roadmap.description.slice(0, 240)}`);
        }

        if (total === 0) {
          lines.push('No skills found in the selected roadmap.');
        }

        if (categorySummaries.length > 0) {
          lines.push(`Categories (in order): ${categorySummaries.join(' | ')}`);
        }

        if (completedSkills.length > 0) {
          const shown = Math.min(5, completedSkills.length);
          const label = completedSkills.length > 5 ? `showing ${shown} of ${completedSkills.length}` : `${shown}`;
          lines.push(
            `Completed (${label}): ${completedSkills
              .slice(0, 5)
              .map((s) => `${s.title} (${s.categoryName})`)
              .join(', ')}`
          );
        }

        const prioritizedSkills = [...inProgress, ...notStarted].slice(0, MAX_SKILLS_PER_ROADMAP_SUMMARY);
        if (inProgress.length > 0) {
          const shown = Math.min(5, inProgress.length);
          const label = inProgress.length > 5 ? `showing ${shown} of ${inProgress.length}` : `${shown}`;
          lines.push(
            `In Progress (${label}): ${inProgress
              .slice(0, 5)
              .map((s) => `${s.title} (${s.categoryName})`)
              .join(', ')}`
          );
        }
        if (notStarted.length > 0) {
          const shown = Math.min(5, notStarted.length);
          const label = notStarted.length > 5 ? `showing ${shown} of ${notStarted.length}` : `${shown}`;
          lines.push(
            `Next Up (${label}): ${notStarted
              .slice(0, 5)
              .map((s) => `${s.title} (${s.categoryName})`)
              .join(', ')}`
          );
        }
        if (prioritizedSkills.length === 0 && total > 0) {
          lines.push('All skills in this roadmap are completed.');
        }

        const focusSkills = selectFocusSkills(allSkills, req.intent.tokens);
        if (focusSkills.length > 0) {
          lines.push('[Focus Skill Details]');
          for (const s of focusSkills) {
            const estLabel = s.estimatedMinutes ? `Est: ${s.estimatedMinutes} min` : 'Est: unestimated';
            lines.push(
              `- ${s.title} (${s.categoryName}, #${s.positionInCategory}/${s.categoryTotal}) | Status: ${s.status} | ${estLabel}`
            );
            if (s.resourceUrl) {
              lines.push(`  User-recorded resource URL (unverified): ${s.resourceUrl}`);
            }
            if (s.description?.trim()) {
              lines.push(`  Description: ${s.description.trim().slice(0, MAX_SKILL_DESCRIPTION_CHARS)}`);
            }
            if (includeSkillNotes && s.notes?.trim()) {
              lines.push(`  User Notes: ${s.notes.trim().slice(0, MAX_SKILL_NOTE_CHARS)}`);
            }
          }
        }

        return {
          sourceName: this.name,
          status: 'OK',
          priority,
          text: lines.join('\n'),
        };
      }

      // General Study mode: up to 3 active roadmaps (fetch 4 for reliable hasMore detection)
      const roadmapsRaw = await prisma.roadmap.findMany({
        where: {
          userId: req.userId,
          status: 'ACTIVE',
        },
        orderBy: { updatedAt: 'desc' },
        take: 4,
        select: {
          title: true,
          dailyTargetMinutes: true,
          categories: {
            orderBy: { order: 'asc' },
            select: {
              name: true,
              skills: {
                orderBy: { order: 'asc' },
                select: {
                  title: true,
                  status: true,
                },
              },
            },
          },
        },
      });

      const hasMoreRoadmaps = roadmapsRaw.length > 3;
      const roadmaps = hasMoreRoadmaps ? roadmapsRaw.slice(0, 3) : roadmapsRaw;

      if (roadmaps.length === 0) {
        return {
          sourceName: this.name,
          status: 'EMPTY',
          priority,
          text:
            req.intent.roadmap || req.intent.isAmbiguous
              ? '[Active Roadmaps]\nNo active roadmaps found.'
              : null,
        };
      }

      const lines: string[] = ['[Active Roadmaps]'];
      for (const rm of roadmaps) {
        let total = 0;
        let completed = 0;
        let nextSkill: string | null = null;
        let firstInProgress: string | null = null;

        for (const cat of rm.categories) {
          for (const skill of cat.skills) {
            total += 1;
            if (skill.status === 'COMPLETED') {
              completed += 1;
            } else if (skill.status === 'IN_PROGRESS' && !firstInProgress) {
              firstInProgress = `${skill.title} (${cat.name})`;
            } else if (skill.status === 'NOT_STARTED' && !nextSkill) {
              nextSkill = `${skill.title} (${cat.name})`;
            }
          }
        }

        const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
        const focus = firstInProgress || nextSkill;
        lines.push(
          `- ${rm.title}: ${pct}% (${completed}/${total} skills), ${rm.dailyTargetMinutes} min/day${focus ? ` | Focus: ${focus}` : ''}`
        );
      }
      if (hasMoreRoadmaps) {
        lines.push('- ...additional active roadmaps exist (showing 3 most recently updated).');
      }

      return {
        sourceName: this.name,
        status: 'OK',
        priority,
        text: lines.join('\n'),
      };
    } catch (error) {
      console.error(
        `[LearningContextBuilder] Source "${this.name}" failed:`,
        error instanceof Error ? error.message : 'Unknown error'
      );
      return {
        sourceName: this.name,
        status: 'ERROR',
        priority,
        text: null,
        errorMessage: 'Unable to retrieve roadmap structure.',
      };
    }
  }
}

export class ProgressSummaryContextSource implements ContextSourceProvider {
  public readonly name = 'progress';

  async fetchContext(req: ContextSourceRequest): Promise<ContextSourceResult> {
    const priority =
      req.intent.progress || req.intent.planning ? 95 : req.intent.isAmbiguous ? 80 : 60;

    try {
      const today = new Date();
      const startOfToday = startOfDay(today);
      const endOfToday = endOfDay(today);
      const sevenDaysAgo = subDays(startOfToday, 6);
      const thirtyDaysAgo = subDays(startOfToday, 29);

      const sessionScope = req.roadmapId
        ? { userId: req.userId, roadmapId: req.roadmapId }
        : { userId: req.userId };

      const [todayAgg, weekAgg, monthAgg, recentDates, skillGroups] = await Promise.all([
        prisma.learningSession.aggregate({
          where: { ...sessionScope, startedAt: { gte: startOfToday, lte: endOfToday } },
          _sum: { durationMinutes: true },
        }),
        prisma.learningSession.aggregate({
          where: { ...sessionScope, startedAt: { gte: sevenDaysAgo, lte: endOfToday } },
          _sum: { durationMinutes: true },
          _count: { _all: true },
        }),
        prisma.learningSession.aggregate({
          where: { ...sessionScope, startedAt: { gte: thirtyDaysAgo, lte: endOfToday } },
          _sum: { durationMinutes: true },
          _count: { _all: true },
        }),
        prisma.learningSession.findMany({
          where: { ...sessionScope, startedAt: { gte: thirtyDaysAgo, lte: endOfToday } },
          select: { startedAt: true },
          orderBy: { startedAt: 'desc' },
          take: 500,
        }),
        prisma.skill.groupBy({
          by: ['status'],
          where: {
            category: {
              roadmap: {
                userId: req.userId,
                ...(req.roadmapId ? { id: req.roadmapId } : {}),
              },
            },
          },
          _count: { _all: true },
        }),
      ]);

      const todayMinutes = todayAgg._sum.durationMinutes ?? 0;
      const weekMinutes = weekAgg._sum.durationMinutes ?? 0;
      const weekSessions = weekAgg._count._all ?? 0;
      const monthMinutes = monthAgg._sum.durationMinutes ?? 0;
      const monthSessions = monthAgg._count._all ?? 0;

      const { distinctDaysLast30, currentStreak } = computeCalendarStreak(
        recentDates.map((r) => r.startedAt),
        today
      );

      let completed = 0;
      let inProgress = 0;
      let notStarted = 0;
      for (const g of skillGroups) {
        if (g.status === 'COMPLETED') completed = g._count._all;
        else if (g.status === 'IN_PROGRESS') inProgress = g._count._all;
        else if (g.status === 'NOT_STARTED') notStarted = g._count._all;
      }

      if (monthSessions === 0 && completed + inProgress + notStarted === 0) {
        return {
          sourceName: this.name,
          status: 'EMPTY',
          priority,
          text:
            req.intent.progress || req.intent.isAmbiguous || req.roadmapId
              ? `[Progress Summary${req.roadmapId ? ' (Selected Roadmap)' : ''}]\nNo learning sessions or skills recorded yet.`
              : null,
        };
      }

      const avg7d = Math.round(weekMinutes / 7);
      const avg30d = Math.round(monthMinutes / 30);
      const activeDayAvg = distinctDaysLast30 > 0 ? Math.round(monthMinutes / distinctDaysLast30) : 0;

      const lines = [
        `[Progress Summary${req.roadmapId ? ' (Selected Roadmap)' : ''}]`,
        `Today: ${todayMinutes} min | Last 7 days: ${weekMinutes} min (${weekSessions} sessions) | Last 30 days: ${monthMinutes} min (${monthSessions} sessions across ${distinctDaysLast30} study days)`,
        `Recorded study pace: ${avg7d} min/day (7d avg) | ${avg30d} min/day (30d avg${distinctDaysLast30 > 0 ? `, ${activeDayAvg} min/active study day` : ''})`,
        `Current streak: ${currentStreak} day(s) | Skills: ${completed} completed, ${inProgress} in progress, ${notStarted} not started`,
      ];

      return {
        sourceName: this.name,
        status: 'OK',
        priority,
        text: lines.join('\n'),
      };
    } catch (error) {
      console.error(
        `[LearningContextBuilder] Source "${this.name}" failed:`,
        error instanceof Error ? error.message : 'Unknown error'
      );
      return {
        sourceName: this.name,
        status: 'ERROR',
        priority,
        text: null,
        errorMessage: 'Unable to retrieve progress statistics.',
      };
    }
  }
}

export class GoalsContextSource implements ContextSourceProvider {
  public readonly name = 'goals';

  async fetchContext(req: ContextSourceRequest): Promise<ContextSourceResult> {
    const priority = req.intent.goals ? 90 : req.intent.isAmbiguous ? 65 : 50;

    try {
      const goalsRaw = await prisma.goal.findMany({
        where: {
          userId: req.userId,
          status: 'ACTIVE',
          ...(req.roadmapId
            ? { OR: [{ roadmapId: req.roadmapId }, { roadmapId: null }] }
            : {}),
        },
        orderBy: [{ deadline: 'asc' }, { createdAt: 'desc' }],
        take: 9,
        select: {
          title: true,
          type: true,
          targetValue: true,
          currentValue: true,
          deadline: true,
          roadmap: {
            select: { title: true },
          },
        },
      });

      const hasMoreGoals = goalsRaw.length > 8;
      const goals = hasMoreGoals ? goalsRaw.slice(0, 8) : goalsRaw;

      if (goals.length === 0) {
        return {
          sourceName: this.name,
          status: 'EMPTY',
          priority,
          text:
            req.intent.goals || req.intent.isAmbiguous
              ? '[Active Goals]\nNo active goals recorded.'
              : null,
        };
      }

      const lines = ['[Active Goals]'];
      for (const goal of goals) {
        const deadlineStr = goal.deadline
          ? `, due ${formatUtcDate(new Date(goal.deadline))}`
          : '';
        const scopeTag = goal.roadmap?.title ? `[${goal.roadmap.title}]` : '[Global]';
        lines.push(
          `- ${goal.title} ${scopeTag}: ${goal.currentValue}/${goal.targetValue} (${goal.type}${deadlineStr})`
        );
      }
      if (hasMoreGoals) {
        lines.push('- ...additional active goals exist (showing 8).');
      }

      return {
        sourceName: this.name,
        status: 'OK',
        priority,
        text: lines.join('\n'),
      };
    } catch (error) {
      console.error(
        `[LearningContextBuilder] Source "${this.name}" failed:`,
        error instanceof Error ? error.message : 'Unknown error'
      );
      return {
        sourceName: this.name,
        status: 'ERROR',
        priority,
        text: null,
        errorMessage: 'Unable to retrieve goals.',
      };
    }
  }
}

export class LearningSessionsContextSource implements ContextSourceProvider {
  public readonly name = 'sessions';

  async fetchContext(req: ContextSourceRequest): Promise<ContextSourceResult> {
    const priority = req.intent.sessions ? 85 : 40;

    // Only query recent sessions when relevant to the user's question (or explicit roadmap)
    if (!req.intent.sessions && !req.intent.progress && !req.roadmapId) {
      return { sourceName: this.name, status: 'EMPTY', priority, text: null };
    }

    try {
      const thirtyDaysAgo = subDays(startOfDay(new Date()), 29);
      const includeNotes = req.intent.includeSessionNotes;
      const limit = includeNotes ? 5 : 6;

      const sessionsRaw = await prisma.learningSession.findMany({
        where: {
          userId: req.userId,
          startedAt: { gte: thirtyDaysAgo },
          ...(req.roadmapId ? { roadmapId: req.roadmapId } : {}),
        },
        orderBy: { startedAt: 'desc' },
        take: limit + 1,
        select: {
          startedAt: true,
          durationMinutes: true,
          ...(includeNotes ? { notes: true } : {}),
          ...(!req.roadmapId
            ? {
                roadmap: {
                  select: { title: true },
                },
              }
            : {}),
          skill: {
            select: {
              title: true,
              category: {
                select: {
                  name: true,
                  ...(!req.roadmapId
                    ? {
                        roadmap: {
                          select: { title: true },
                        },
                      }
                    : {}),
                },
              },
            },
          },
        },
      });

      const hasMoreSessions = sessionsRaw.length > limit;
      const sessions = hasMoreSessions ? sessionsRaw.slice(0, limit) : sessionsRaw;

      if (sessions.length === 0) {
        return {
          sourceName: this.name,
          status: 'EMPTY',
          priority,
          text: `[Recent Learning Sessions${req.roadmapId ? ' (Selected Roadmap)' : ''}]\nNo learning sessions recorded in the last 30 days.`,
        };
      }

      const lines = [`[Recent Learning Sessions${req.roadmapId ? ' (Selected Roadmap)' : ''}]`];
      for (const s of sessions) {
        const dateStr = format(new Date(s.startedAt), 'yyyy-MM-dd');
        const roadmapObj = !req.roadmapId && 'roadmap' in s ? (s.roadmap as { title?: string } | null) : null;
        const skillRoadmapTitle =
          !req.roadmapId &&
          s.skill?.category &&
          'roadmap' in s.skill.category &&
          (s.skill.category as { roadmap?: { title?: string } }).roadmap?.title;
        const resolvedRoadmapName = roadmapObj?.title || skillRoadmapTitle || null;
        const skillLabel = s.skill?.title
          ? `${s.skill.title}${s.skill.category?.name ? ` (${s.skill.category.name})` : ''}`
          : resolvedRoadmapName || req.roadmapId
            ? 'Roadmap study session'
            : 'General study session';
        const roadmapTitle =
          !req.roadmapId && resolvedRoadmapName
            ? ` [Roadmap: ${resolvedRoadmapName}]`
            : '';
        let noteSuffix = '';
        if (includeNotes && 'notes' in s && typeof s.notes === 'string' && s.notes.trim()) {
          noteSuffix = ` — Note: ${s.notes.trim().slice(0, MAX_SESSION_NOTE_CHARS)}`;
        }
        lines.push(`- ${dateStr}: ${s.durationMinutes} min on ${skillLabel}${roadmapTitle}${noteSuffix}`);
      }
      if (hasMoreSessions) {
        lines.push(`- ...additional sessions exist in the last 30 days (showing latest ${limit}).`);
      }

      return {
        sourceName: this.name,
        status: 'OK',
        priority,
        text: lines.join('\n'),
      };
    } catch (error) {
      console.error(
        `[LearningContextBuilder] Source "${this.name}" failed:`,
        error instanceof Error ? error.message : 'Unknown error'
      );
      return {
        sourceName: this.name,
        status: 'ERROR',
        priority,
        text: null,
        errorMessage: 'Unable to retrieve recent learning sessions.',
      };
    }
  }
}
