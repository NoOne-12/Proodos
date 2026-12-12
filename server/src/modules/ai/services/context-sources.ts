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
    const priority = req.roadmapId || req.intent.roadmap ? 100 : 75;

    try {
      if (req.roadmapId) {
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
                  },
                },
              },
            },
          },
        });

        if (!roadmap) {
          return { sourceName: this.name, status: 'EMPTY', priority, text: null };
        }

        const allSkills: Array<{
          title: string;
          categoryName: string;
          status: string;
          estimatedMinutes: number | null;
        }> = [];
        for (const cat of roadmap.categories) {
          for (const skill of cat.skills) {
            allSkills.push({
              title: skill.title,
              categoryName: cat.name,
              status: skill.status,
              estimatedMinutes: skill.estimatedMinutes,
            });
          }
        }

        const total = allSkills.length;
        const completed = allSkills.filter((s) => s.status === 'COMPLETED').length;
        const inProgress = allSkills.filter((s) => s.status === 'IN_PROGRESS');
        const notStarted = allSkills.filter((s) => s.status === 'NOT_STARTED');
        const progressPct = total > 0 ? Math.round((completed / total) * 100) : 0;

        const lines: string[] = [
          `[Selected Roadmap: ${roadmap.title}]`,
          `Status: ${roadmap.status} | Daily target: ${roadmap.dailyTargetMinutes} min/day | Progress: ${progressPct}% (${completed}/${total} skills completed)`,
        ];

        if (roadmap.targetDate) {
          lines.push(`Target date: ${format(new Date(roadmap.targetDate), 'yyyy-MM-dd')}`);
        }
        if (roadmap.description) {
          lines.push(`Description: ${roadmap.description.slice(0, 240)}`);
        }

        const prioritizedSkills = [...inProgress, ...notStarted].slice(0, MAX_SKILLS_PER_ROADMAP_SUMMARY);
        if (inProgress.length > 0) {
          lines.push(
            `In Progress: ${inProgress
              .slice(0, 5)
              .map((s) => `${s.title} (${s.categoryName})`)
              .join(', ')}`
          );
        }
        if (notStarted.length > 0) {
          lines.push(
            `Next Up: ${notStarted
              .slice(0, 5)
              .map((s) => `${s.title} (${s.categoryName})`)
              .join(', ')}`
          );
        }
        if (prioritizedSkills.length === 0 && total > 0) {
          lines.push('All skills in this roadmap are completed.');
        }

        return {
          sourceName: this.name,
          status: 'OK',
          priority,
          text: lines.join('\n'),
        };
      }

      // General Study mode: up to 3 active roadmaps
      const roadmaps = await prisma.roadmap.findMany({
        where: {
          userId: req.userId,
          status: 'ACTIVE',
        },
        orderBy: { updatedAt: 'desc' },
        take: 3,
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

      if (roadmaps.length === 0) {
        return {
          sourceName: this.name,
          status: 'EMPTY',
          priority,
          text: req.intent.roadmap ? '[Active Roadmaps]\nNo active roadmaps found.' : null,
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
    const priority = req.intent.progress ? 95 : req.intent.isAmbiguous ? 80 : 60;

    try {
      const today = new Date();
      const startOfToday = startOfDay(today);
      const endOfToday = endOfDay(today);
      const sevenDaysAgo = subDays(startOfToday, 6);
      const thirtyDaysAgo = subDays(startOfToday, 29);

      const sessionScope = req.roadmapId
        ? { userId: req.userId, skill: { category: { roadmapId: req.roadmapId } } }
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
          text: req.intent.progress
            ? '[Progress Summary]\nNo learning sessions or skills recorded yet.'
            : null,
        };
      }

      const lines = [
        `[Progress Summary${req.roadmapId ? ' (Selected Roadmap)' : ''}]`,
        `Today: ${todayMinutes} min | Last 7 days: ${weekMinutes} min (${weekSessions} sessions) | Last 30 days: ${monthMinutes} min (${monthSessions} sessions across ${distinctDaysLast30} study days)`,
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
      const goals = await prisma.goal.findMany({
        where: {
          userId: req.userId,
          status: 'ACTIVE',
          ...(req.roadmapId
            ? { OR: [{ roadmapId: req.roadmapId }, { roadmapId: null }] }
            : {}),
        },
        orderBy: [{ deadline: 'asc' }, { createdAt: 'desc' }],
        take: 8,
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

      if (goals.length === 0) {
        return {
          sourceName: this.name,
          status: 'EMPTY',
          priority,
          text: req.intent.goals ? '[Active Goals]\nNo active goals set.' : null,
        };
      }

      const lines = ['[Active Goals]'];
      for (const goal of goals) {
        const deadlineStr = goal.deadline
          ? `, due ${format(new Date(goal.deadline), 'yyyy-MM-dd')}`
          : '';
        const roadmapStr = goal.roadmap?.title ? ` [${goal.roadmap.title}]` : '';
        lines.push(
          `- ${goal.title}${roadmapStr}: ${goal.currentValue}/${goal.targetValue} (${goal.type}${deadlineStr})`
        );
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

      const sessions = await prisma.learningSession.findMany({
        where: {
          userId: req.userId,
          startedAt: { gte: thirtyDaysAgo },
          ...(req.roadmapId
            ? { skill: { category: { roadmapId: req.roadmapId } } }
            : {}),
        },
        orderBy: { startedAt: 'desc' },
        take: includeNotes ? 5 : 6,
        select: {
          startedAt: true,
          durationMinutes: true,
          ...(includeNotes ? { notes: true } : {}),
          skill: {
            select: {
              title: true,
              category: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      });

      if (sessions.length === 0) {
        return {
          sourceName: this.name,
          status: 'EMPTY',
          priority,
          text: req.intent.sessions
            ? '[Recent Learning Sessions]\nNo learning sessions logged in the last 30 days.'
            : null,
        };
      }

      const lines = ['[Recent Learning Sessions]'];
      for (const s of sessions) {
        const dateStr = format(new Date(s.startedAt), 'yyyy-MM-dd');
        const skillLabel = s.skill?.title
          ? `${s.skill.title}${s.skill.category?.name ? ` (${s.skill.category.name})` : ''}`
          : 'Study session';
        let noteSuffix = '';
        if (includeNotes && 'notes' in s && typeof s.notes === 'string' && s.notes.trim()) {
          noteSuffix = ` — Note: ${s.notes.trim().slice(0, MAX_SESSION_NOTE_CHARS)}`;
        }
        lines.push(`- ${dateStr}: ${s.durationMinutes} min on ${skillLabel}${noteSuffix}`);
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
