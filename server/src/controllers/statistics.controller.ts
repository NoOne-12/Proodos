import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import {
  formatDateKeyInTz,
  getDateKeyMetadata,
  getDayOfWeekInTz,
  getMonthStartDateKey,
  getWeekStartDateKey,
  resolveTimezone,
  shiftDateKey,
} from '../utils/timezone';

export const getStatistics = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const timeZone = resolveTimezone(req);
    const todayKey = formatDateKeyInTz(new Date(), timeZone);
    const yesterdayKey = shiftDateKey(todayKey, -1);
    const weekStartKey = getWeekStartDateKey(todayKey, 1);
    const monthStartKey = getMonthStartDateKey(todayKey);

    // All sessions (including general, roadmap-level, and completed/archived roadmaps)
    const allSessions = await prisma.learningSession.findMany({
      where: { userId },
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
      orderBy: { startedAt: 'desc' },
    });

    let totalMinutes = 0;
    let todayMinutes = 0;
    let weekMinutes = 0;
    let monthMinutes = 0;

    const dayMinutesMap: Record<string, number> = {};
    const categoryDistributionMap: Record<string, number> = {};
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const productivityByDay = dayNames.map((dayName) => ({ day: dayName, minutes: 0 }));

    for (const s of allSessions) {
      totalMinutes += s.durationMinutes;
      const started = new Date(s.startedAt);
      const dateKey = formatDateKeyInTz(started, timeZone);

      dayMinutesMap[dateKey] = (dayMinutesMap[dateKey] ?? 0) + s.durationMinutes;

      if (dateKey === todayKey) todayMinutes += s.durationMinutes;
      if (dateKey >= weekStartKey && dateKey <= todayKey) weekMinutes += s.durationMinutes;
      if (dateKey >= monthStartKey && dateKey <= todayKey) monthMinutes += s.durationMinutes;

      const dayIndex = getDayOfWeekInTz(started, timeZone);
      productivityByDay[dayIndex].minutes += s.durationMinutes;

      const catName = s.skill?.category?.name
        ? s.skill.category.name
        : s.roadmap?.title
          ? `${s.roadmap.title} (Roadmap Focus)`
          : 'General Study';
      categoryDistributionMap[catName] =
        (categoryDistributionMap[catName] || 0) + s.durationMinutes;
    }

    // Skills stats (all roadmaps)
    const allSkills = await prisma.skill.findMany({
      where: {
        category: {
          roadmap: { userId },
        },
      },
      select: { status: true },
    });

    const totalSkills = allSkills.length;
    const completedSkills = allSkills.filter((s) => s.status === 'COMPLETED').length;
    const inProgressSkills = allSkills.filter((s) => s.status === 'IN_PROGRESS').length;
    const notStartedSkills = allSkills.filter((s) => s.status === 'NOT_STARTED').length;

    // Roadmaps stats (ACTIVE, COMPLETED, ARCHIVED remain visible)
    const roadmaps = await prisma.roadmap.findMany({
      where: { userId },
      include: {
        categories: {
          include: { skills: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const roadmapSummaries = roadmaps.map((r) => {
      let rTotal = 0;
      let rDone = 0;
      r.categories.forEach((c) => {
        c.skills.forEach((s) => {
          rTotal++;
          if (s.status === 'COMPLETED') rDone++;
        });
      });
      return {
        id: r.id,
        title: r.title,
        status: r.status,
        totalSkills: rTotal,
        completedSkills: rDone,
        progress: rTotal > 0 ? Math.round((rDone / rTotal) * 100) : 0,
      };
    });

    const categoryDistribution = Object.keys(categoryDistributionMap).map((name) => ({
      name,
      minutes: categoryDistributionMap[name],
      hours: +(categoryDistributionMap[name] / 60).toFixed(1),
    }));

    const last30Days = Array.from({ length: 30 }).map((_, i) => {
      const dateKey = shiftDateKey(todayKey, -(29 - i));
      const meta = getDateKeyMetadata(dateKey);
      return {
        date: dateKey,
        label: meta.label,
        minutes: dayMinutesMap[dateKey] ?? 0,
      };
    });

    // Streak calculation in user timezone
    let currentStreak = 0;
    let longestStreak = 0;
    const uniqueDaysDesc = Object.keys(dayMinutesMap).sort((a, b) => b.localeCompare(a));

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
        totalHours: +(totalMinutes / 60).toFixed(1),
        totalMinutes,
        todayMinutes,
        weekMinutes,
        monthMinutes,
        totalSkills,
        completedSkills,
        inProgressSkills,
        notStartedSkills,
        currentStreak,
        longestStreak,
        roadmapSummaries,
        categoryDistribution,
        last30Days,
        productivityByDay,
      },
    });
  } catch (error) {
    next(error);
  }
};
