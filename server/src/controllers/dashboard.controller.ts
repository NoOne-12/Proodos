import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import {
  formatDateKeyInTz,
  getDateKeyMetadata,
  getWeekStartDateKey,
  resolveTimezone,
  shiftDateKey,
} from '../utils/timezone';

export const getDashboardStats = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const timeZone = resolveTimezone(req);
    const now = new Date();
    const todayKey = formatDateKeyInTz(now, timeZone);
    const yesterdayKey = shiftDateKey(todayKey, -1);
    const weekStartKey = getWeekStartDateKey(todayKey, 1);

    // 1. Fetch user sessions (ordered newest first) & active roadmaps
    const [allSessions, recentSessions, activeRoadmapsRaw] = await Promise.all([
      prisma.learningSession.findMany({
        where: { userId },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true, durationMinutes: true },
      }),
      prisma.learningSession.findMany({
        where: { userId },
        orderBy: { startedAt: 'desc' },
        take: 5,
        include: {
          roadmap: {
            select: { id: true, title: true, status: true },
          },
          skill: {
            include: {
              category: {
                include: { roadmap: true },
              },
            },
          },
        },
      }),
      prisma.roadmap.findMany({
        where: { userId, status: 'ACTIVE' },
        include: {
          categories: {
            orderBy: { order: 'asc' },
            include: {
              skills: {
                orderBy: [{ order: 'asc' }, { id: 'asc' }],
              },
            },
          },
        },
      }),
    ]);

    // Deterministic roadmap ordering: targetDate ASC NULLS LAST, updatedAt DESC, id ASC
    const activeRoadmapsSorted = [...activeRoadmapsRaw].sort((a, b) => {
      if (a.targetDate && b.targetDate) {
        const diff = new Date(a.targetDate).getTime() - new Date(b.targetDate).getTime();
        if (diff !== 0) return diff;
      } else if (a.targetDate && !b.targetDate) {
        return -1;
      } else if (!a.targetDate && b.targetDate) {
        return 1;
      }
      const updatedDiff = new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      if (updatedDiff !== 0) return updatedDiff;
      return a.id.localeCompare(b.id);
    });

    // 2. Aggregate multi-roadmap progress, daily targets & deterministic recommendation
    let totalSkills = 0;
    let completedSkillsCount = 0;
    let inProgressSkillsCount = 0;
    let remainingSkillsCount = 0;
    let globalFirstInProgress: any = null;
    let globalFirstNotStarted: any = null;

    const activeRoadmaps = activeRoadmapsSorted.map((roadmap) => {
      let rTotal = 0;
      let rCompleted = 0;
      let rInProgress = 0;
      let rFirstInProgress: any = null;
      let rFirstNotStarted: any = null;

      roadmap.categories.forEach((category) => {
        category.skills.forEach((skill) => {
          rTotal++;
          totalSkills++;
          if (skill.status === 'COMPLETED') {
            rCompleted++;
            completedSkillsCount++;
          } else if (skill.status === 'IN_PROGRESS') {
            rInProgress++;
            inProgressSkillsCount++;
            const enriched = {
              ...skill,
              categoryName: category.name,
              roadmapTitle: roadmap.title,
              roadmapId: roadmap.id,
            };
            if (!rFirstInProgress) rFirstInProgress = enriched;
            if (!globalFirstInProgress) globalFirstInProgress = enriched;
          } else {
            remainingSkillsCount++;
            const enriched = {
              ...skill,
              categoryName: category.name,
              roadmapTitle: roadmap.title,
              roadmapId: roadmap.id,
            };
            if (!rFirstNotStarted) rFirstNotStarted = enriched;
            if (!globalFirstNotStarted) globalFirstNotStarted = enriched;
          }
        });
      });

      return {
        id: roadmap.id,
        title: roadmap.title,
        status: roadmap.status,
        dailyTargetMinutes: roadmap.dailyTargetMinutes,
        targetDate: roadmap.targetDate,
        totalSkills: rTotal,
        completedSkills: rCompleted,
        inProgressSkills: rInProgress,
        progress: rTotal > 0 ? Math.round((rCompleted / rTotal) * 100) : 0,
        recommendedSkill: rFirstInProgress || rFirstNotStarted || null,
      };
    });

    const overallProgress =
      totalSkills > 0 ? Math.round((completedSkillsCount / totalSkills) * 100) : 0;
    const todaysTarget =
      activeRoadmapsSorted.length > 0
        ? activeRoadmapsSorted.reduce((sum, r) => sum + r.dailyTargetMinutes, 0)
        : 30;
    const recommendedSkill = globalFirstInProgress || globalFirstNotStarted || null;

    // 3. Bucket sessions by IANA timezone dateKey
    const dayMap: Record<string, { minutes: number; count: number }> = {};
    let todaysLearningTime = 0;
    let weeklyLearningMinutes = 0;

    for (const s of allSessions) {
      const dateKey = formatDateKeyInTz(new Date(s.startedAt), timeZone);
      if (!dayMap[dateKey]) {
        dayMap[dateKey] = { minutes: 0, count: 0 };
      }
      dayMap[dateKey].minutes += s.durationMinutes;
      dayMap[dateKey].count += 1;

      if (dateKey === todayKey) {
        todaysLearningTime += s.durationMinutes;
      }
      if (dateKey >= weekStartKey && dateKey <= todayKey) {
        weeklyLearningMinutes += s.durationMinutes;
      }
    }

    // 4. Weekly chart (last 7 days in user timezone)
    const weeklyChart = Array.from({ length: 7 }).map((_, i) => {
      const dateKey = shiftDateKey(todayKey, -(6 - i));
      const meta = getDateKeyMetadata(dateKey);
      return {
        date: dateKey,
        dayName: meta.dayName,
        minutes: dayMap[dateKey]?.minutes ?? 0,
      };
    });

    // 5. Activity Calendar heatmap (last 84 days in user timezone)
    const activityCalendar = Array.from({ length: 84 }).map((_, i) => {
      const dateKey = shiftDateKey(todayKey, -(83 - i));
      const meta = getDateKeyMetadata(dateKey);
      const data = dayMap[dateKey] || { minutes: 0, count: 0 };
      return {
        date: dateKey,
        dayName: meta.dayName,
        monthName: meta.monthName,
        minutes: data.minutes,
        count: data.count,
        level: data.minutes === 0 ? 0 : data.minutes < 30 ? 1 : data.minutes < 60 ? 2 : 3,
      };
    });

    // 6. Accurate Streak Calculation in user timezone
    let currentStreak = 0;
    let longestStreak = 0;
    const uniqueDaysDesc = Object.keys(dayMap).sort((a, b) => b.localeCompare(a));

    if (uniqueDaysDesc.length > 0) {
      if (uniqueDaysDesc[0] === todayKey || uniqueDaysDesc[0] === yesterdayKey) {
        currentStreak = 1;
        let expectedPrev = shiftDateKey(uniqueDaysDesc[0], -1);
        for (let i = 1; i < uniqueDaysDesc.length; i++) {
          if (uniqueDaysDesc[i] === expectedPrev) {
            currentStreak++;
            expectedPrev = shiftDateKey(uniqueDaysDesc[i], -1);
          } else {
            break;
          }
        }
      }

      let maxStreak = 1;
      let running = 1;
      for (let i = 0; i < uniqueDaysDesc.length - 1; i++) {
        if (uniqueDaysDesc[i + 1] === shiftDateKey(uniqueDaysDesc[i], -1)) {
          running++;
          maxStreak = Math.max(maxStreak, running);
        } else {
          running = 1;
        }
      }
      longestStreak = Math.max(maxStreak, currentStreak);
    }

    res.json({
      success: true,
      data: {
        todaysLearningTime,
        todaysTarget,
        weeklyLearningMinutes,
        currentStreak,
        longestStreak,
        overallProgress,
        completedSkillsCount,
        inProgressSkillsCount,
        remainingSkillsCount,
        recommendedSkill,
        activeRoadmapsCount: activeRoadmaps.length,
        activeRoadmaps,
        weeklyChart,
        activityCalendar,
        recentActivity: recentSessions,
      },
    });
  } catch (error) {
    next(error);
  }
};
