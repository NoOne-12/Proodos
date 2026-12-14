import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { formatDateKeyInTz, resolveTimezone } from '../utils/timezone';

export const getNotifications = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const timeZone = resolveTimezone(req);
    const todayKey = formatDateKeyInTz(new Date(), timeZone);
    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);

    const [existingNotifs, recentSessions, activeRoadmaps] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      prisma.learningSession.findMany({
        where: {
          userId,
          startedAt: { gte: twoDaysAgo },
        },
        select: { startedAt: true, durationMinutes: true },
      }),
      prisma.roadmap.findMany({
        where: { userId, status: 'ACTIVE' },
        include: {
          categories: { include: { skills: true } },
        },
      }),
    ]);

    // 1. Summed daily target across all ACTIVE roadmaps (fallback 30)
    const todayMinutes = recentSessions
      .filter((s) => formatDateKeyInTz(new Date(s.startedAt), timeZone) === todayKey)
      .reduce((acc, curr) => acc + curr.durationMinutes, 0);

    const targetMinutes =
      activeRoadmaps.length > 0
        ? activeRoadmaps.reduce((sum, r) => sum + r.dailyTargetMinutes, 0)
        : 30;

    if (todayMinutes >= targetMinutes && todayMinutes > 0) {
      const alreadyNotified = existingNotifs.some(
        (n) =>
          n.type === 'ACHIEVEMENT' &&
          n.linkUrl === '/statistics' &&
          formatDateKeyInTz(new Date(n.createdAt), timeZone) === todayKey
      );
      if (!alreadyNotified) {
        await prisma.notification.create({
          data: {
            userId,
            title: '🎯 Daily Target Reached!',
            message: `Awesome work! You completed ${todayMinutes} focus minutes today, surpassing your ${targetMinutes}m target.`,
            type: 'ACHIEVEMENT',
            linkUrl: '/statistics',
          },
        });
      }
    }

    // 2. Check completion milestones across all ACTIVE roadmaps
    for (const roadmap of activeRoadmaps) {
      let totalSkills = 0;
      let completedSkills = 0;
      roadmap.categories.forEach((c) => {
        c.skills.forEach((s) => {
          totalSkills++;
          if (s.status === 'COMPLETED') completedSkills++;
        });
      });

      if (totalSkills > 0 && completedSkills === totalSkills) {
        const roadmapLink = `/roadmaps/${roadmap.id}`;
        const alreadyNotified = existingNotifs.some(
          (n) => n.type === 'ACHIEVEMENT' && n.linkUrl === roadmapLink
        );
        if (!alreadyNotified) {
          await prisma.notification.create({
            data: {
              userId,
              title: `🎉 Completed ${roadmap.title}!`,
              message: `Congratulations! You have mastered all ${totalSkills} skills in your ${roadmap.title} roadmap.`,
              type: 'ACHIEVEMENT',
              linkUrl: roadmapLink,
            },
          });
        }
      }
    }

    const notifs = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });

    const unreadCount = notifs.filter((n) => !n.read).length;

    res.json({
      success: true,
      data: notifs,
      unreadCount,
    });
  } catch (error) {
    next(error);
  }
};

export const markAsRead = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);

    await prisma.notification.updateMany({
      where: { id, userId },
      data: { read: true },
    });

    res.json({ success: true, message: 'Notification marked as read' });
  } catch (error) {
    next(error);
  }
};

export const markAllAsRead = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;

    await prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });

    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (error) {
    next(error);
  }
};
