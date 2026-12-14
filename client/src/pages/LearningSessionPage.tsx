import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  Sparkles,
  CheckCircle2,
  BookOpen,
  FileText,
  Flame,
  AlertTriangle,
  Layers,
  Globe,
  Clock,
  CalendarPlus,
} from 'lucide-react';
import { RootState } from '../store';
import api from '../services/api';
import { Roadmap, Skill } from '../types';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import {
  MAX_SESSION_MINUTES,
  SessionMode,
  usePersistentTimer,
} from '../hooks/usePersistentTimer';

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toLocalTimeStr(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

const LearningSessionPage: React.FC = () => {
  const location = useLocation();
  const user = useSelector((state: RootState) => state.auth.user);

  const [entryTab, setEntryTab] = useState<'TIMER' | 'MANUAL'>('TIMER');
  const [roadmaps, setRoadmaps] = useState<Roadmap[]>([]);
  const [mode, setMode] = useState<SessionMode>('SKILL');
  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string>('');
  const [selectedSkillId, setSelectedSkillId] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  // Manual / Retroactive logging state
  const [manualDate, setManualDate] = useState<string>(() => toLocalDateStr(new Date()));
  const [manualStartTime, setManualStartTime] = useState<string>(() =>
    toLocalTimeStr(new Date(Date.now() - 30 * 60000))
  );
  const [manualEndTime, setManualEndTime] = useState<string>(() => toLocalTimeStr(new Date()));
  const [manualDuration, setManualDuration] = useState<number>(30);
  const [manualError, setManualError] = useState<string | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // >720m recovery adjustment state
  const [adjustedMinutes, setAdjustedMinutes] = useState<number>(MAX_SESSION_MINUTES);

  const {
    timerState,
    secondsElapsed,
    isRunning,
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
  } = usePersistentTimer(user?.id);

  // Sync UI state from recovered timer if one exists
  useEffect(() => {
    if (timerState) {
      setMode(timerState.mode);
      setSelectedRoadmapId(timerState.roadmapId || '');
      setSelectedSkillId(timerState.skillId || '');
      setNotes(timerState.notes || '');
    }
  }, [timerState?.timerId]);

  // Auto-recompute manual duration when date/start/end change
  useEffect(() => {
    if (!manualDate || !manualStartTime || !manualEndTime) return;
    const start = new Date(`${manualDate}T${manualStartTime}:00`);
    const end = new Date(`${manualDate}T${manualEndTime}:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return;
    if (end.getTime() <= start.getTime()) {
      end.setDate(end.getDate() + 1);
    }
    const diffMins = Math.round((end.getTime() - start.getTime()) / 60000);
    if (diffMins > 0) {
      setManualDuration(Math.min(MAX_SESSION_MINUTES, diffMins));
    }
  }, [manualDate, manualStartTime, manualEndTime]);

  // Load roadmaps and skills
  useEffect(() => {
    const fetchRoadmaps = async () => {
      try {
        setLoading(true);
        const res = await api.get('/roadmaps');
        if (res.data.success) {
          const list: Roadmap[] = res.data.data;
          setRoadmaps(list);

          const stateRoadmapId = (location.state as any)?.roadmapId;
          const stateSkillId = (location.state as any)?.skillId;

          if (!timerState) {
            if (stateRoadmapId) {
              setMode(stateSkillId ? 'SKILL' : 'ROADMAP');
              setSelectedRoadmapId(stateRoadmapId);
              if (stateSkillId) setSelectedSkillId(stateSkillId);
            } else {
              const activeRoadmaps = list
                .filter((r) => r.status === 'ACTIVE')
                .sort(
                  (a, b) =>
                    new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
                );
              if (activeRoadmaps.length > 0) {
                setMode('SKILL');
                setSelectedRoadmapId(activeRoadmaps[0].id);
              } else {
                setMode('GENERAL');
                setSelectedRoadmapId('');
                setSelectedSkillId('');
              }
            }
          }
        }
      } catch (err) {
        console.error('Failed to load roadmaps for learning session', err);
      } finally {
        setLoading(false);
      }
    };

    fetchRoadmaps();
  }, [location.state]);

  // Set default skill when roadmap changes in SKILL mode
  useEffect(() => {
    if (mode !== 'SKILL') {
      if (selectedSkillId) setSelectedSkillId('');
      return;
    }
    if (selectedRoadmapId) {
      const rm = roadmaps.find((r) => r.id === selectedRoadmapId);
      if (rm && rm.categories) {
        const allSkills = rm.categories.flatMap((c) => c.skills || []);
        if (allSkills.length > 0 && !allSkills.some((s) => s.id === selectedSkillId)) {
          setSelectedSkillId(allSkills[0].id);
        } else if (allSkills.length === 0) {
          setSelectedSkillId('');
        }
      }
    }
  }, [mode, selectedRoadmapId, roadmaps]);

  const handleModeChange = (nextMode: SessionMode) => {
    if (isRunning) return;
    setMode(nextMode);
    if (nextMode === 'GENERAL') {
      setSelectedRoadmapId('');
      setSelectedSkillId('');
      updateMetadata({ mode: 'GENERAL', roadmapId: null, skillId: null });
    } else if (nextMode === 'ROADMAP') {
      const fallbackRoadmapId =
        selectedRoadmapId ||
        roadmaps.find((r) => r.status === 'ACTIVE')?.id ||
        roadmaps[0]?.id ||
        '';
      setSelectedRoadmapId(fallbackRoadmapId);
      setSelectedSkillId('');
      updateMetadata({ mode: 'ROADMAP', roadmapId: fallbackRoadmapId || null, skillId: null });
    } else {
      const fallbackRoadmapId =
        selectedRoadmapId ||
        roadmaps.find((r) => r.status === 'ACTIVE')?.id ||
        roadmaps[0]?.id ||
        '';
      setSelectedRoadmapId(fallbackRoadmapId);
      updateMetadata({ mode: 'SKILL', roadmapId: fallbackRoadmapId || null });
    }
  };

  const handleStart = () => {
    if (mode === 'SKILL' && !selectedSkillId) {
      alert('Please select a skill, or switch to Roadmap Focus / General Study.');
      return;
    }
    if (mode === 'ROADMAP' && !selectedRoadmapId) {
      alert('Please select a roadmap, or switch to General Study.');
      return;
    }
    startOrResume({
      mode,
      roadmapId: mode === 'GENERAL' ? null : selectedRoadmapId || null,
      skillId: mode === 'SKILL' ? selectedSkillId || null : null,
      notes,
    });
  };

  const handleReset = () => {
    if (window.confirm('Reset timer and discard current progress?')) {
      reset();
      setNotes('');
    }
  };

  const buildPayloadIds = () => ({
    roadmapId: mode === 'GENERAL' ? null : selectedRoadmapId || null,
    skillId: mode === 'SKILL' ? selectedSkillId || null : null,
  });

  const handleFinishSession = async (overrideMinutes?: number) => {
    if (mode === 'SKILL' && !selectedSkillId) {
      alert('Please select a skill, or switch to Roadmap Focus / General Study.');
      return;
    }
    if (mode === 'ROADMAP' && !selectedRoadmapId) {
      alert('Please select a roadmap, or switch to General Study.');
      return;
    }

    const totalMinutes = overrideMinutes ?? Math.max(1, Math.round(secondsElapsed / 60));
    if (totalMinutes > MAX_SESSION_MINUTES) {
      setAdjustedMinutes(MAX_SESSION_MINUTES);
      setExceedsMaxModalOpen(true);
      return;
    }

    const nowMs = Date.now();
    const startedAt = new Date(
      Math.min(timerState?.startedAtMs ?? nowMs, nowMs - totalMinutes * 60000)
    );
    const { roadmapId, skillId } = buildPayloadIds();

    try {
      setSubmitting(true);
      const res = await api.post('/learning/sessions', {
        roadmapId,
        skillId,
        clientSessionId: timerState?.clientSessionId || generateUuid(),
        startedAt: startedAt.toISOString(),
        durationMinutes: totalMinutes,
        notes: notes.trim() || undefined,
      });

      if (res.data.success) {
        markSaved();
        setNotes('');
        setSuccessMessage(
          `Awesome work! Saved ${totalMinutes} minutes of focused study.`
        );
        setTimeout(() => setSuccessMessage(null), 5000);
      }
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to save session');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSplitAndSave = async () => {
    const totalMinutes = Math.max(1, Math.round(secondsElapsed / 60));
    const chunks: number[] = [];
    let remaining = totalMinutes;
    while (remaining > 0) {
      const chunk = Math.min(MAX_SESSION_MINUTES, remaining);
      chunks.push(chunk);
      remaining -= chunk;
    }

    const nowMs = Date.now();
    // Anchor baseStartMs so every chunk's [chunkStart, chunkEnd] window fits strictly before nowMs
    const baseStartMs = Math.min(
      timerState?.startedAtMs ?? nowMs - totalMinutes * 60000,
      nowMs - totalMinutes * 60000
    );
    const { roadmapId, skillId } = buildPayloadIds();

    try {
      setSubmitting(true);
      let cursorMs = baseStartMs;
      for (let i = 0; i < chunks.length; i++) {
        const chunkMinutes = chunks[i];
        const chunkStart = new Date(cursorMs);
        const chunkEnd = new Date(cursorMs + chunkMinutes * 60000);
        await api.post('/learning/sessions', {
          roadmapId,
          skillId,
          clientSessionId:
            i === 0 && timerState?.clientSessionId
              ? timerState.clientSessionId
              : generateUuid(),
          startedAt: chunkStart.toISOString(),
          endedAt: chunkEnd.toISOString(),
          durationMinutes: chunkMinutes,
          notes: notes.trim()
            ? `${notes.trim()} (Part ${i + 1}/${chunks.length})`
            : `Split session (Part ${i + 1}/${chunks.length})`,
        });
        cursorMs += chunkMinutes * 60000;
      }

      markSaved();
      setNotes('');
      setSuccessMessage(
        `Saved ${totalMinutes} minutes across ${chunks.length} sessions.`
      );
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to save split sessions');
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);

    if (mode === 'SKILL' && !selectedSkillId) {
      setManualError('Please select a skill, or switch to Roadmap Focus / General Study.');
      return;
    }
    if (mode === 'ROADMAP' && !selectedRoadmapId) {
      setManualError('Please select a roadmap, or switch to General Study.');
      return;
    }

    const start = new Date(`${manualDate}T${manualStartTime}:00`);
    const end = new Date(`${manualDate}T${manualEndTime}:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setManualError('Please provide valid study date, start time, and end time.');
      return;
    }
    if (end.getTime() <= start.getTime()) {
      end.setDate(end.getDate() + 1);
    }

    const now = new Date();
    if (start.getTime() > now.getTime() || end.getTime() > now.getTime()) {
      setManualError('Study date and times cannot be in the future.');
      return;
    }

    const dur = Math.round(Number(manualDuration));
    if (!Number.isFinite(dur) || dur < 1 || dur > MAX_SESSION_MINUTES) {
      setManualError(`Duration must be between 1 and ${MAX_SESSION_MINUTES} minutes.`);
      return;
    }

    const windowMinutes = Math.ceil((end.getTime() - start.getTime()) / 60000);
    if (dur > windowMinutes) {
      setManualError(
        `Duration (${dur}m) cannot exceed the start-to-end window (${windowMinutes}m).`
      );
      return;
    }

    const { roadmapId, skillId } = buildPayloadIds();

    try {
      setSubmitting(true);
      const res = await api.post('/learning/sessions', {
        roadmapId,
        skillId,
        clientSessionId: generateUuid(),
        startedAt: start.toISOString(),
        endedAt: end.toISOString(),
        durationMinutes: dur,
        notes: notes.trim() || undefined,
      });

      if (res.data.success) {
        setNotes('');
        setSuccessMessage(`Logged ${dur} minutes of study.`);
        setTimeout(() => setSuccessMessage(null), 5000);
      }
    } catch (err: any) {
      setManualError(err.response?.data?.message || 'Failed to log session.');
    } finally {
      setSubmitting(false);
    }
  };

  const formatTime = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${hrs > 0 ? `${hrs.toString().padStart(2, '0')}:` : ''}${mins
      .toString()
      .padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const currentRoadmap = roadmaps.find((r) => r.id === selectedRoadmapId);
  const currentSkills: Skill[] =
    currentRoadmap?.categories?.flatMap((c) => c.skills || []) || [];
  const activeSkill = currentSkills.find((s) => s.id === selectedSkillId);
  const recoveredMinutes = Math.round(secondsElapsed / 60);
  const isCrossMidnight = manualStartTime && manualEndTime && manualEndTime <= manualStartTime;

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border-color)] pb-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--secondary)] mb-1">
            <Flame className="w-4 h-4 text-[var(--secondary)]" />
            Focus & Mastery Engine
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[var(--primary)] font-serif">
            Learning Focus Session
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
            Track live focus or log retroactive study sessions across skills, roadmaps, or general study.
          </p>
        </div>

        <div className="flex gap-1.5 p-1 rounded-xl bg-black/5 dark:bg-white/5 border border-[var(--border-color)] self-start">
          <button
            type="button"
            onClick={() => setEntryTab('TIMER')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              entryTab === 'TIMER'
                ? 'bg-[var(--primary)] text-white shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            Focus Timer
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => setEntryTab('MANUAL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 ${
              entryTab === 'MANUAL'
                ? 'bg-[var(--primary)] text-white shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            Log Past Session
          </button>
        </div>
      </div>

      {isMirrorTab && (
        <div className="p-4 rounded-2xl bg-[var(--secondary)]/10 border border-[var(--secondary)]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[var(--text-main)]">
            <AlertTriangle className="w-4 h-4 text-[var(--secondary)] shrink-0" />
            <span>Timer is currently owned by another browser tab (Mirror Mode).</span>
          </div>
          <Button size="sm" onClick={requestTakeover}>
            Take Over Timer Here
          </Button>
        </div>
      )}

      {ownershipUncertain && (
        <div className="p-4 rounded-2xl bg-[var(--color-brand-ochre)]/10 border border-[var(--color-brand-ochre)]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[var(--text-main)]">
            <AlertTriangle className="w-4 h-4 text-[var(--color-brand-ochre)] shrink-0" />
            <span>Timer ownership conflict or stale lease detected. Paused to prevent duplicate timers.</span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={requestTakeover}>
              Continue Here
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setOwnershipUncertain(false)}
            >
              Keep Paused
            </Button>
          </div>
        </div>
      )}

      {successMessage && (
        <div className="p-4 rounded-2xl bg-[var(--accent)]/15 border border-[var(--accent)]/30 text-[var(--accent)] flex items-center gap-3 font-semibold text-sm animate-in fade-in">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-5">
        {entryTab === 'TIMER' ? (
          <Card className="lg:col-span-3 border-[var(--border-color)] shadow-md flex flex-col justify-between">
            <CardHeader className="text-center pb-2">
              <span className="text-xs font-bold uppercase tracking-widest text-[var(--text-muted)]">
                {isRunning ? '🟢 Active Focus Mode' : '⚪ Session Paused / Ready'}
              </span>
              <CardTitle className="text-4xl sm:text-6xl font-mono font-black text-[var(--primary)] tracking-tight py-4">
                {formatTime(secondsElapsed)}
              </CardTitle>
              <p className="text-xs text-[var(--text-muted)]">
                {mode === 'GENERAL'
                  ? 'Targeting: General Study Session'
                  : mode === 'ROADMAP'
                    ? `Targeting Roadmap: ${currentRoadmap?.title || 'Select a roadmap'}`
                    : activeSkill
                      ? `Targeting: ${activeSkill.title}`
                      : 'Select a skill to focus on'}
              </p>
            </CardHeader>

            <CardContent className="space-y-6 pt-0">
              <div className="flex flex-wrap items-center justify-center gap-3">
                {!isRunning ? (
                  <Button
                    onClick={handleStart}
                    size="lg"
                    disabled={isMirrorTab || loading}
                    className="px-8 py-3 bg-[var(--primary)] hover:bg-[var(--primary)]/90 text-white font-bold flex items-center gap-2 rounded-2xl shadow"
                  >
                    <Play className="w-5 h-5 fill-current" />
                    {secondsElapsed > 0 ? 'Resume Timer' : 'Start Focus Session'}
                  </Button>
                ) : (
                  <Button
                    onClick={pause}
                    size="lg"
                    disabled={isMirrorTab}
                    className="px-8 py-3 bg-[var(--color-brand-ochre)] hover:bg-[var(--color-brand-ochre)]/90 text-white font-bold flex items-center gap-2 rounded-2xl shadow"
                  >
                    <Pause className="w-5 h-5 fill-current" />
                    Pause Timer
                  </Button>
                )}

                <Button
                  onClick={() => handleFinishSession()}
                  variant="outline"
                  size="lg"
                  disabled={secondsElapsed < 5 || submitting || isMirrorTab}
                  className="px-6 py-3 border-[var(--border-color)] font-bold flex items-center gap-2 rounded-2xl"
                >
                  <Square className="w-4 h-4 fill-current text-[var(--color-brand-brick)]" />
                  {submitting ? 'Saving...' : 'Finish & Save Session'}
                </Button>

                {secondsElapsed > 0 && !isRunning && !isMirrorTab && (
                  <Button
                    onClick={handleReset}
                    variant="ghost"
                    size="sm"
                    className="text-xs text-[var(--text-muted)] flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset
                  </Button>
                )}
              </div>

              <div className="pt-4 border-t border-[var(--border-color)] space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" />
                  Session Notes & Key Insights
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    updateMetadata({ notes: e.target.value });
                  }}
                  placeholder="Write what you learned, breakthroughs, problems solved, or reference links..."
                  className="w-full h-28 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-3 text-xs sm:text-sm placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
                />
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card className="lg:col-span-3 border-[var(--border-color)] shadow-md">
            <CardHeader>
              <CardTitle className="text-lg font-bold font-serif text-[var(--primary)] flex items-center gap-2">
                <CalendarPlus className="w-4 h-4" />
                Log Retroactive / Manual Session
              </CardTitle>
              <p className="text-xs text-[var(--text-muted)]">
                Record study time completed offline or earlier today.
              </p>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleManualSubmit} className="space-y-4">
                {manualError && (
                  <div className="p-3 rounded-xl bg-[var(--color-brand-brick)]/10 border border-[var(--color-brand-brick)]/30 text-xs font-semibold text-[var(--color-brand-brick)]">
                    {manualError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="manual-date"
                      className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1"
                    >
                      Study Date
                    </label>
                    <input
                      id="manual-date"
                      type="date"
                      value={manualDate}
                      max={toLocalDateStr(new Date())}
                      onChange={(e) => setManualDate(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="manual-start"
                      className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1"
                    >
                      Start Time
                    </label>
                    <input
                      id="manual-start"
                      type="time"
                      value={manualStartTime}
                      onChange={(e) => setManualStartTime(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="manual-end"
                      className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1"
                    >
                      End Time
                    </label>
                    <input
                      id="manual-end"
                      type="time"
                      value={manualEndTime}
                      onChange={(e) => setManualEndTime(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs font-semibold"
                    />
                  </div>
                </div>

                {isCrossMidnight && (
                  <p className="text-[11px] font-semibold text-[var(--secondary)]">
                    Crosses midnight: End time will be recorded on the following day.
                  </p>
                )}

                <div>
                  <label
                    htmlFor="manual-duration"
                    className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1"
                  >
                    Duration (1–{MAX_SESSION_MINUTES} minutes)
                  </label>
                  <input
                    id="manual-duration"
                    type="number"
                    min={1}
                    max={MAX_SESSION_MINUTES}
                    value={manualDuration}
                    onChange={(e) => setManualDuration(Number(e.target.value))}
                    required
                    className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs font-semibold"
                  />
                </div>

                <div>
                  <label
                    htmlFor="manual-notes"
                    className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1"
                  >
                    Notes (Optional)
                  </label>
                  <textarea
                    id="manual-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="What did you practice or review?"
                    className="w-full h-24 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-3 text-xs sm:text-sm"
                  />
                </div>

                <Button type="submit" disabled={submitting} className="w-full">
                  {submitting ? 'Saving Session...' : 'Save Retroactive Session'}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}

        <Card className="lg:col-span-2 border-[var(--border-color)] shadow-sm space-y-4">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-bold font-serif text-[var(--primary)] flex items-center gap-2">
              <BookOpen className="w-4 h-4" />
              Focus Target
            </CardTitle>
            <p className="text-xs text-[var(--text-muted)]">
              Choose Skill, Roadmap, or General Study mode.
            </p>
          </CardHeader>

          <CardContent className="space-y-4 pt-0">
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/5 dark:bg-white/5 border border-[var(--border-color)]">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => handleModeChange('SKILL')}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all ${
                  mode === 'SKILL'
                    ? 'bg-[var(--primary)] text-white shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                <BookOpen className="w-3 h-3" />
                Skill
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => handleModeChange('ROADMAP')}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all ${
                  mode === 'ROADMAP'
                    ? 'bg-[var(--primary)] text-white shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                <Layers className="w-3 h-3" />
                Roadmap
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => handleModeChange('GENERAL')}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all ${
                  mode === 'GENERAL'
                    ? 'bg-[var(--primary)] text-white shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                <Globe className="w-3 h-3" />
                General
              </button>
            </div>

            {mode !== 'GENERAL' && (
              <div>
                <label className="block text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5">
                  Roadmap
                </label>
                <select
                  value={selectedRoadmapId}
                  onChange={(e) => {
                    setSelectedRoadmapId(e.target.value);
                    updateMetadata({ roadmapId: e.target.value || null });
                  }}
                  disabled={isRunning}
                  className="w-full h-11 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
                >
                  {roadmaps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title} ({r.status})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {mode === 'SKILL' && (
              <div>
                <label className="block text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5">
                  Skill / Competency
                </label>
                {currentSkills.length > 0 ? (
                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                    {currentSkills.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => {
                          if (!isRunning) {
                            setSelectedSkillId(s.id);
                            updateMetadata({ skillId: s.id });
                          }
                        }}
                        className={`p-2.5 rounded-xl border text-xs font-semibold cursor-pointer transition-all flex items-center justify-between ${
                          selectedSkillId === s.id
                            ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] shadow-sm'
                            : 'border-[var(--border-color)] bg-black/5 dark:bg-white/5 hover:border-black/20 text-[var(--text-main)]'
                        } ${isRunning ? 'opacity-60 cursor-not-allowed' : ''}`}
                      >
                        <span className="truncate">{s.title}</span>
                        <span
                          className={`text-[9px] px-2 py-0.5 rounded-md uppercase font-bold ${
                            s.status === 'COMPLETED'
                              ? 'bg-[var(--accent)] text-white'
                              : s.status === 'IN_PROGRESS'
                                ? 'bg-[var(--secondary)] text-white'
                                : 'bg-black/10 dark:bg-white/10 text-[var(--text-muted)]'
                          }`}
                        >
                          {s.status.replace('_', ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 text-center border border-dashed border-[var(--border-color)] rounded-xl text-xs text-[var(--text-muted)]">
                    No skills in this roadmap. Switch to Roadmap or General mode.
                  </div>
                )}
              </div>
            )}

            {mode === 'ROADMAP' && currentRoadmap && (
              <div className="p-3 rounded-xl bg-[var(--primary)]/5 border border-[var(--primary)]/20 text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0" />
                <span>
                  Logging directly to <strong>{currentRoadmap.title}</strong> (Daily target:{' '}
                  <strong>{currentRoadmap.dailyTargetMinutes} mins</strong>).
                </span>
              </div>
            )}

            {mode === 'GENERAL' && (
              <div className="p-3 rounded-xl bg-[var(--primary)]/5 border border-[var(--primary)]/20 text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                <Globe className="w-4 h-4 text-[var(--primary)] shrink-0" />
                <span>
                  General study sessions count toward your streaks, study time, and global DURATION goals.
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* >720m Recovery Modal */}
      <Modal
        isOpen={exceedsMaxModalOpen}
        onClose={() => setExceedsMaxModalOpen(false)}
        title="Recovered Timer Exceeds 720-Minute Limit"
      >
        <div className="space-y-4 text-xs sm:text-sm">
          <p className="text-[var(--text-muted)]">
            Your recovered session has <strong>{recoveredMinutes} minutes</strong> elapsed. A single
            saved session cannot exceed <strong>{MAX_SESSION_MINUTES} minutes</strong> (12 hours).
            Your elapsed time has been preserved—choose how to save it:
          </p>

          <div className="p-3 rounded-xl border border-[var(--border-color)] space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Option 1: Adjust Duration (1–{MAX_SESSION_MINUTES} mins)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={MAX_SESSION_MINUTES}
                value={adjustedMinutes}
                onChange={(e) =>
                  setAdjustedMinutes(
                    Math.max(1, Math.min(MAX_SESSION_MINUTES, Number(e.target.value) || 1))
                  )
                }
                className="w-28 h-9 px-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] font-mono font-bold"
              />
              <Button
                size="sm"
                disabled={submitting}
                onClick={() => handleFinishSession(adjustedMinutes)}
              >
                Save Adjusted ({adjustedMinutes}m)
              </Button>
            </div>
          </div>

          <div className="p-3 rounded-xl border border-[var(--border-color)] flex items-center justify-between gap-3">
            <div>
              <p className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)]">
                Option 2: Split Full {recoveredMinutes}m
              </p>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Saves sequential sessions of up to {MAX_SESSION_MINUTES} minutes each.
              </p>
            </div>
            <Button size="sm" variant="outline" disabled={submitting} onClick={handleSplitAndSave}>
              Split & Save
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default LearningSessionPage;
