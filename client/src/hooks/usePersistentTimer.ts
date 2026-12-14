import { useState, useEffect, useRef, useCallback } from 'react';

export type SessionMode = 'SKILL' | 'ROADMAP' | 'GENERAL';

export interface PersistedTimerState {
  version: 1;
  userId: string;
  timerId: string;
  clientSessionId: string;
  status: 'RUNNING' | 'PAUSED';
  startedAtMs: number;
  lastResumedAtMs: number | null;
  accumulatedMs: number;
  pausedAtMs: number | null;
  mode: SessionMode;
  roadmapId: string | null;
  skillId: string | null;
  notes: string;
  ownerTabId: string;
  leaseExpiresAtMs: number;
  updatedAtMs: number;
}

const LEASE_TTL_MS = 15_000;
const HEARTBEAT_MS = 5_000;
export const MAX_SESSION_MINUTES = 720;

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getTimerStorageKey(userId: string): string {
  return `proodos_active_timer:${userId}`;
}

export function computeElapsedMs(state: PersistedTimerState | null, nowMs = Date.now()): number {
  if (!state) return 0;
  if (state.status === 'PAUSED' || state.lastResumedAtMs === null) {
    return Math.max(0, state.accumulatedMs);
  }
  return Math.max(0, state.accumulatedMs + Math.max(0, nowMs - state.lastResumedAtMs));
}

export function readPersistedTimer(userId: string): PersistedTimerState | null {
  try {
    const raw = localStorage.getItem(getTimerStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedTimerState;
    if (parsed && parsed.version === 1 && parsed.userId === userId) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function usePersistentTimer(userId: string | undefined) {
  const tabIdRef = useRef<string>(generateUuid());
  const lockReleaseRef = useRef<(() => void) | null>(null);
  const isLocalOwnerRef = useRef<boolean>(false);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const [timerState, setTimerState] = useState<PersistedTimerState | null>(() =>
    userId ? readPersistedTimer(userId) : null
  );
  const [secondsElapsed, setSecondsElapsed] = useState<number>(() =>
    userId ? Math.floor(computeElapsedMs(readPersistedTimer(userId)) / 1000) : 0
  );
  const [isMirrorTab, setIsMirrorTab] = useState<boolean>(false);
  const [ownershipUncertain, setOwnershipUncertain] = useState<boolean>(false);
  const [exceedsMaxModalOpen, setExceedsMaxModalOpen] = useState<boolean>(false);

  const supportsWebLocks =
    typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function';

  const broadcast = useCallback(
    (payload: Record<string, unknown>) => {
      try {
        channelRef.current?.postMessage({ ...payload, senderTabId: tabIdRef.current });
      } catch {
        // Ignore channel errors
      }
    },
    []
  );

  const releaseWebLock = useCallback(() => {
    isLocalOwnerRef.current = false;
    if (lockReleaseRef.current) {
      lockReleaseRef.current();
      lockReleaseRef.current = null;
    }
  }, []);

  const persistState = useCallback(
    (next: PersistedTimerState | null) => {
      if (!userId) return;
      const key = getTimerStorageKey(userId);
      if (next === null) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(next));
      }
      setTimerState(next);
      setSecondsElapsed(Math.floor(computeElapsedMs(next) / 1000));
    },
    [userId]
  );

  const acquireOwnershipAndRun = useCallback(
    async (
      buildNext: (prev: PersistedTimerState | null, nowMs: number) => PersistedTimerState,
      forceTakeover = false
    ) => {
      if (!userId) return;
      const nowMs = Date.now();

      if (supportsWebLocks) {
        if (lockReleaseRef.current) {
          const next = buildNext(readPersistedTimer(userId), nowMs);
          next.ownerTabId = tabIdRef.current;
          next.leaseExpiresAtMs = nowMs + LEASE_TTL_MS;
          next.updatedAtMs = nowMs;
          persistState(next);
          setIsMirrorTab(false);
          setOwnershipUncertain(false);
          broadcast({ type: 'TIMER_SYNC', state: next });
          return;
        }

        navigator.locks.request(
          `proodos_timer_owner_${userId}`,
          { ifAvailable: !forceTakeover },
          async (lock) => {
            if (!lock) {
              isLocalOwnerRef.current = false;
              setIsMirrorTab(true);
              return;
            }
            isLocalOwnerRef.current = true;
            setIsMirrorTab(false);
            setOwnershipUncertain(false);
            const current = readPersistedTimer(userId);
            const tNow = Date.now();
            const next = buildNext(current, tNow);
            next.ownerTabId = tabIdRef.current;
            next.leaseExpiresAtMs = tNow + LEASE_TTL_MS;
            next.updatedAtMs = tNow;
            persistState(next);
            broadcast({ type: 'TIMER_SYNC', state: next });

            await new Promise<void>((resolve) => {
              lockReleaseRef.current = resolve;
            });
          }
        );
      } else {
        // Fallback: lease-based coordination (cannot guarantee atomic mutual exclusion)
        const existing = readPersistedTimer(userId);
        if (
          !forceTakeover &&
          existing &&
          existing.status === 'RUNNING' &&
          existing.ownerTabId !== tabIdRef.current &&
          existing.leaseExpiresAtMs > nowMs
        ) {
          isLocalOwnerRef.current = false;
          setIsMirrorTab(true);
          return;
        }
        isLocalOwnerRef.current = true;
        setIsMirrorTab(false);
        setOwnershipUncertain(false);
        const next = buildNext(existing, nowMs);
        next.ownerTabId = tabIdRef.current;
        next.leaseExpiresAtMs = nowMs + LEASE_TTL_MS;
        next.updatedAtMs = nowMs;
        persistState(next);
        broadcast({ type: 'TIMER_SYNC', state: next });
      }
    },
    [userId, supportsWebLocks, persistState, broadcast]
  );

  // Recovery on mount / userId change
  useEffect(() => {
    if (!userId) return;
    const recovered = readPersistedTimer(userId);
    if (!recovered) {
      setTimerState(null);
      setSecondsElapsed(0);
      return;
    }

    const elapsedMs = computeElapsedMs(recovered);
    const recoveredMinutes = Math.round(elapsedMs / 60000);

    if (recoveredMinutes > MAX_SESSION_MINUTES) {
      // Never silently truncate or discard; pause and require user adjustment/split
      const pausedState: PersistedTimerState = {
        ...recovered,
        status: 'PAUSED',
        accumulatedMs: elapsedMs,
        lastResumedAtMs: null,
        pausedAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      persistState(pausedState);
      setExceedsMaxModalOpen(true);
      return;
    }

    setTimerState(recovered);
    setSecondsElapsed(Math.floor(elapsedMs / 1000));

    if (recovered.status === 'RUNNING') {
      if (supportsWebLocks) {
        navigator.locks.request(
          `proodos_timer_owner_${userId}`,
          { ifAvailable: true },
          async (lock) => {
            if (!lock) {
              isLocalOwnerRef.current = false;
              setIsMirrorTab(true);
              return;
            }
            isLocalOwnerRef.current = true;
            setIsMirrorTab(false);
            const latest = readPersistedTimer(userId);
            if (latest && latest.status === 'RUNNING') {
              persistState({
                ...latest,
                ownerTabId: tabIdRef.current,
                leaseExpiresAtMs: Date.now() + LEASE_TTL_MS,
              });
            }
            await new Promise<void>((resolve) => {
              lockReleaseRef.current = resolve;
            });
          }
        );
      } else if (
        recovered.ownerTabId !== tabIdRef.current &&
        recovered.leaseExpiresAtMs > Date.now()
      ) {
        setIsMirrorTab(true);
      } else if (recovered.ownerTabId !== tabIdRef.current) {
        // Uncertain lease in unsupported browser
        const paused: PersistedTimerState = {
          ...recovered,
          status: 'PAUSED',
          accumulatedMs: elapsedMs,
          lastResumedAtMs: null,
          pausedAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        persistState(paused);
        setOwnershipUncertain(true);
      }
    }
  }, [userId, supportsWebLocks, persistState]);

  // Cross-tab BroadcastChannel + storage event listener
  useEffect(() => {
    if (!userId) return;

    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(`proodos_timer_sync_${userId}`);
      channelRef.current = ch;
      ch.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.senderTabId === tabIdRef.current) return;

        if (msg.type === 'TAKEOVER_REQUEST') {
          const current = readPersistedTimer(userId);
          if (current && current.status === 'RUNNING' && lockReleaseRef.current) {
            const nowMs = Date.now();
            const flushed: PersistedTimerState = {
              ...current,
              accumulatedMs: computeElapsedMs(current, nowMs),
              lastResumedAtMs: nowMs,
              updatedAtMs: nowMs,
            };
            persistState(flushed);
            releaseWebLock();
            setIsMirrorTab(true);
            broadcast({ type: 'LOCK_RELEASED', targetTabId: msg.senderTabId });
          }
        } else if (msg.type === 'TIMER_SYNC') {
          setTimerState(msg.state);
          setSecondsElapsed(Math.floor(computeElapsedMs(msg.state) / 1000));
          setIsMirrorTab(
            Boolean(msg.state?.status === 'RUNNING' && msg.state.ownerTabId !== tabIdRef.current)
          );
        } else if (msg.type === 'SESSION_SAVED' || msg.type === 'TIMER_RESET') {
          releaseWebLock();
          setTimerState(null);
          setSecondsElapsed(0);
          setIsMirrorTab(false);
          setExceedsMaxModalOpen(false);
        }
      };
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key !== getTimerStorageKey(userId)) return;
      const latest = readPersistedTimer(userId);
      setTimerState(latest);
      setSecondsElapsed(Math.floor(computeElapsedMs(latest) / 1000));
      if (!latest) {
        releaseWebLock();
        setIsMirrorTab(false);
        return;
      }
      if (
        !supportsWebLocks &&
        latest.status === 'RUNNING' &&
        latest.ownerTabId !== tabIdRef.current
      ) {
        if (isLocalOwnerRef.current) {
          // Conflict detected in fallback mode: pause local ticker and prompt user
          isLocalOwnerRef.current = false;
          const paused: PersistedTimerState = {
            ...latest,
            status: 'PAUSED',
            accumulatedMs: computeElapsedMs(latest),
            lastResumedAtMs: null,
            pausedAtMs: Date.now(),
            updatedAtMs: Date.now(),
          };
          persistState(paused);
          setOwnershipUncertain(true);
        } else {
          setIsMirrorTab(true);
        }
      } else if (latest.ownerTabId !== tabIdRef.current) {
        isLocalOwnerRef.current = false;
      }
    };

    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      channelRef.current?.close();
      channelRef.current = null;
      releaseWebLock();
    };
  }, [userId, supportsWebLocks, persistState, releaseWebLock, broadcast]);

  // 1-second UI tick + heartbeat + live 720m guard
  useEffect(() => {
    if (!timerState || timerState.status !== 'RUNNING') return;

    const tickInterval = setInterval(() => {
      const elapsedMs = computeElapsedMs(timerState);
      const mins = Math.round(elapsedMs / 60000);
      if (mins > MAX_SESSION_MINUTES && !isMirrorTab) {
        const paused: PersistedTimerState = {
          ...timerState,
          status: 'PAUSED',
          accumulatedMs: elapsedMs,
          lastResumedAtMs: null,
          pausedAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        releaseWebLock();
        persistState(paused);
        setExceedsMaxModalOpen(true);
        broadcast({ type: 'TIMER_SYNC', state: paused });
        return;
      }
      setSecondsElapsed(Math.floor(elapsedMs / 1000));
    }, 1000);

    const heartbeatInterval =
      !isMirrorTab && userId
        ? setInterval(() => {
            const latest = readPersistedTimer(userId);
            if (latest && latest.status === 'RUNNING' && latest.ownerTabId === tabIdRef.current) {
              const nowMs = Date.now();
              localStorage.setItem(
                getTimerStorageKey(userId),
                JSON.stringify({
                  ...latest,
                  leaseExpiresAtMs: nowMs + LEASE_TTL_MS,
                  updatedAtMs: nowMs,
                })
              );
            }
          }, HEARTBEAT_MS)
        : null;

    return () => {
      clearInterval(tickInterval);
      if (heartbeatInterval) clearInterval(heartbeatInterval);
    };
  }, [timerState, isMirrorTab, userId, persistState, releaseWebLock, broadcast]);

  const startOrResume = useCallback(
    (opts: { mode: SessionMode; roadmapId: string | null; skillId: string | null; notes: string }) => {
      acquireOwnershipAndRun((prev, nowMs) => {
        if (prev) {
          return {
            ...prev,
            status: 'RUNNING',
            lastResumedAtMs: nowMs,
            pausedAtMs: null,
            mode: opts.mode,
            roadmapId: opts.roadmapId,
            skillId: opts.skillId,
            notes: opts.notes,
          };
        }
        return {
          version: 1,
          userId: userId!,
          timerId: generateUuid(),
          clientSessionId: generateUuid(),
          status: 'RUNNING',
          startedAtMs: nowMs,
          lastResumedAtMs: nowMs,
          accumulatedMs: 0,
          pausedAtMs: null,
          mode: opts.mode,
          roadmapId: opts.roadmapId,
          skillId: opts.skillId,
          notes: opts.notes,
          ownerTabId: tabIdRef.current,
          leaseExpiresAtMs: nowMs + LEASE_TTL_MS,
          updatedAtMs: nowMs,
        };
      });
    },
    [userId, acquireOwnershipAndRun]
  );

  const pause = useCallback(() => {
    if (!userId) return;
    const current = readPersistedTimer(userId);
    if (!current) return;
    const nowMs = Date.now();
    const next: PersistedTimerState = {
      ...current,
      status: 'PAUSED',
      accumulatedMs: computeElapsedMs(current, nowMs),
      lastResumedAtMs: null,
      pausedAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    releaseWebLock();
    persistState(next);
    broadcast({ type: 'TIMER_SYNC', state: next });
  }, [userId, releaseWebLock, persistState, broadcast]);

  const reset = useCallback(() => {
    releaseWebLock();
    persistState(null);
    setExceedsMaxModalOpen(false);
    setOwnershipUncertain(false);
    setIsMirrorTab(false);
    broadcast({ type: 'TIMER_RESET' });
  }, [releaseWebLock, persistState, broadcast]);

  const markSaved = useCallback(() => {
    releaseWebLock();
    persistState(null);
    setExceedsMaxModalOpen(false);
    setOwnershipUncertain(false);
    setIsMirrorTab(false);
    broadcast({ type: 'SESSION_SAVED' });
  }, [releaseWebLock, persistState, broadcast]);

  const requestTakeover = useCallback(() => {
    if (!userId) return;
    broadcast({ type: 'TAKEOVER_REQUEST' });
    setTimeout(() => {
      acquireOwnershipAndRun(
        (prev, nowMs) =>
          prev
            ? {
                ...prev,
                status: 'RUNNING',
                lastResumedAtMs: nowMs,
                pausedAtMs: null,
              }
            : {
                version: 1,
                userId,
                timerId: generateUuid(),
                clientSessionId: generateUuid(),
                status: 'RUNNING',
                startedAtMs: nowMs,
                lastResumedAtMs: nowMs,
                accumulatedMs: 0,
                pausedAtMs: null,
                mode: 'GENERAL',
                roadmapId: null,
                skillId: null,
                notes: '',
                ownerTabId: tabIdRef.current,
                leaseExpiresAtMs: nowMs + LEASE_TTL_MS,
                updatedAtMs: nowMs,
              },
        true
      );
    }, 100);
  }, [userId, broadcast, acquireOwnershipAndRun]);

  const updateMetadata = useCallback(
    (patch: Partial<Pick<PersistedTimerState, 'mode' | 'roadmapId' | 'skillId' | 'notes'>>) => {
      if (!userId) return;
      const current = readPersistedTimer(userId);
      if (!current) return;
      const next = { ...current, ...patch, updatedAtMs: Date.now() };
      persistState(next);
      broadcast({ type: 'TIMER_SYNC', state: next });
    },
    [userId, persistState, broadcast]
  );

  return {
    timerState,
    secondsElapsed,
    isRunning: timerState?.status === 'RUNNING',
    isPaused: timerState?.status === 'PAUSED',
    isMirrorTab,
    ownershipUncertain,
    setOwnershipUncertain,
    exceedsMaxModalOpen,
    setExceedsMaxModalOpen,
    startOrResume,
    pause,
    reset,
    markSaved,
    requestTakeover,
    updateMetadata,
    generateUuid,
  };
}
