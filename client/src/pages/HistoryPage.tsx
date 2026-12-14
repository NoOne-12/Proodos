import React, { useEffect, useState } from 'react';
import {
  Clock,
  Calendar,
  FileText,
  Search,
  Edit3,
  Trash2,
} from 'lucide-react';
import api from '../services/api';
import { LearningSession, Roadmap } from '../types';
import { Card, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';

const HistoryPage: React.FC = () => {
  const [sessions, setSessions] = useState<LearningSession[]>([]);
  const [roadmaps, setRoadmaps] = useState<Roadmap[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [selectedFilter, setSelectedFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Edit Modal State
  const [editingSession, setEditingSession] = useState<LearningSession | null>(null);
  const [editRoadmapId, setEditRoadmapId] = useState<string>('');
  const [editSkillId, setEditSkillId] = useState<string>('');
  const [editStartedAt, setEditStartedAt] = useState<string>('');
  const [editEndedAt, setEditEndedAt] = useState<string>('');
  const [editDuration, setEditDuration] = useState<number>(30);
  const [editNotes, setEditNotes] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const toLocalDateTimeInput = (iso?: string | null): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day}T${hh}:${mm}`;
  };

  const fetchHistory = async () => {
    try {
      setLoading(true);
      setError(null);
      const params =
        selectedFilter === 'general'
          ? { scope: 'general' }
          : selectedFilter
            ? { roadmapId: selectedFilter }
            : undefined;

      const [sessionsRes, roadmapsRes] = await Promise.all([
        api.get('/learning/sessions', { params }),
        api.get('/roadmaps'),
      ]);

      if (sessionsRes.data.success) setSessions(sessionsRes.data.data);
      if (roadmapsRes.data.success) setRoadmaps(roadmapsRes.data.data);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to fetch history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, [selectedFilter]);

  const openEditModal = (session: LearningSession) => {
    setEditingSession(session);
    setEditRoadmapId(session.roadmapId || session.skill?.category?.roadmapId || '');
    setEditSkillId(session.skillId || '');
    setEditStartedAt(toLocalDateTimeInput(session.startedAt));
    setEditEndedAt(toLocalDateTimeInput(session.endedAt));
    setEditDuration(session.durationMinutes);
    setEditNotes(session.notes || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSession) return;
    try {
      setSaving(true);
      await api.patch(`/learning/sessions/${editingSession.id}`, {
        roadmapId: editRoadmapId ? editRoadmapId : null,
        skillId: editRoadmapId && editSkillId ? editSkillId : null,
        startedAt: editStartedAt ? new Date(editStartedAt).toISOString() : undefined,
        endedAt: editEndedAt ? new Date(editEndedAt).toISOString() : null,
        durationMinutes: Math.min(720, Math.max(1, Number(editDuration) || 1)),
        notes: editNotes.trim() || null,
      });
      setEditingSession(null);
      fetchHistory();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to update session');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (!window.confirm('Delete this learning session? Associated DURATION goals will be recalculated.')) {
      return;
    }
    try {
      await api.delete(`/learning/sessions/${sessionId}`);
      fetchHistory();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to delete session');
    }
  };

  const filteredSessions = sessions.filter((s) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const skillMatch = s.skill?.title?.toLowerCase().includes(q);
    const catMatch = s.skill?.category?.name?.toLowerCase().includes(q);
    const roadmapMatch =
      s.roadmap?.title?.toLowerCase().includes(q) ||
      s.skill?.category?.roadmap?.title?.toLowerCase().includes(q);
    const notesMatch = s.notes?.toLowerCase().includes(q);
    return Boolean(skillMatch || catMatch || roadmapMatch || notesMatch);
  });

  const totalMinutes = filteredSessions.reduce((acc, curr) => acc + curr.durationMinutes, 0);
  const editRoadmapObj = roadmaps.find((r) => r.id === editRoadmapId);
  const editSkills = editRoadmapObj?.categories?.flatMap((c) => c.skills || []) || [];

  return (
    <div className="space-y-8 max-w-5xl mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border-color)] pb-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--primary)] mb-1">
            <Clock className="w-4 h-4" />
            Session Archives
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[var(--primary)] font-serif">
            Learning History & Notes
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
            Complete timeline of skill-focused, roadmap-level, and general study sessions.
          </p>
        </div>

        <div className="flex items-center gap-3 bg-[var(--bg-surface)] px-4 py-2 rounded-2xl border border-[var(--border-color)]">
          <Clock className="w-4 h-4 text-[var(--secondary)]" />
          <div className="text-xs font-semibold">
            <span>Filtered Total: </span>
            <strong className="text-[var(--secondary)] font-bold">{totalMinutes} mins</strong> (
            {+(totalMinutes / 60).toFixed(1)} hrs)
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-3 bg-[var(--bg-surface)] p-3.5 rounded-2xl border border-[var(--border-color)] shadow-sm">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by roadmap, skill, category, or notes..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
          />
        </div>

        <div className="w-full sm:w-64">
          <select
            value={selectedFilter}
            onChange={(e) => setSelectedFilter(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
          >
            <option value="">All Sessions</option>
            <option value="general">General Study Only</option>
            {roadmaps.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <div className="space-y-4 animate-pulse">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 rounded-2xl bg-black/5 dark:bg-white/5 border border-[var(--border-color)]"
            />
          ))}
        </div>
      ) : error ? (
        <div className="p-8 text-center rounded-2xl border border-[var(--color-brand-brick)]/20 bg-[var(--color-brand-brick)]/5">
          <p className="text-sm font-semibold text-[var(--color-brand-brick)] mb-4">{error}</p>
          <Button onClick={fetchHistory}>Retry</Button>
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="p-12 text-center border-2 border-dashed border-[var(--border-color)] rounded-2xl bg-[var(--bg-surface)]">
          <Clock className="w-12 h-12 text-[var(--text-muted)] mx-auto mb-3 opacity-40" />
          <h3 className="text-lg font-bold font-serif">No Session Records Found</h3>
          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-md mx-auto">
            {searchQuery || selectedFilter
              ? 'No sessions match your search filters.'
              : 'Complete a learning session in Focus Mode to start building your study log.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredSessions.map((session) => {
            const roadmapTitle =
              session.roadmap?.title || session.skill?.category?.roadmap?.title || null;
            const isGeneral = !roadmapTitle && !session.skill;
            const isRoadmapLevel = Boolean(roadmapTitle && !session.skill);

            return (
              <Card
                key={session.id}
                className="border-[var(--border-color)] shadow-sm hover:border-[var(--primary)]/50 transition-all"
              >
                <CardContent className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-[var(--primary)] px-2 py-0.5 rounded-md bg-[var(--primary)]/10">
                        {isGeneral ? 'General Study' : roadmapTitle}
                      </span>
                      {session.skill?.category?.name && (
                        <>
                          <span className="text-[var(--text-muted)]">•</span>
                          <span className="font-semibold text-[var(--text-muted)]">
                            {session.skill.category.name}
                          </span>
                        </>
                      )}
                      {isRoadmapLevel && (
                        <>
                          <span className="text-[var(--text-muted)]">•</span>
                          <span className="font-semibold text-[var(--text-muted)]">
                            Roadmap Focus
                          </span>
                        </>
                      )}
                      <span className="text-[var(--text-muted)]">•</span>
                      <span className="text-[var(--text-muted)] flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {new Date(session.startedAt).toLocaleString([], {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </span>
                    </div>

                    <h3 className="text-lg font-bold font-serif text-[var(--text-main)]">
                      {session.skill?.title ||
                        (isRoadmapLevel ? `${roadmapTitle} Study` : 'General Study Session')}
                    </h3>

                    {session.notes && (
                      <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 border border-[var(--border-color)] text-xs text-[var(--text-main)] italic flex items-start gap-2">
                        <FileText className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
                        <p className="whitespace-pre-wrap">{session.notes}</p>
                      </div>
                    )}
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--border-color)] gap-2">
                    <div className="text-right">
                      <div className="text-2xl sm:text-3xl font-black font-mono text-[var(--secondary)]">
                        {session.durationMinutes}
                      </div>
                      <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                        Minutes Tracked
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEditModal(session)}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-black/5 dark:hover:bg-white/5"
                        title="Edit Session"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteSession(session.id)}
                        className="p-1.5 rounded-lg text-[var(--color-brand-brick)] hover:bg-[var(--color-brand-brick)]/10"
                        title="Delete Session"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={Boolean(editingSession)}
        onClose={() => setEditingSession(null)}
        title="Edit Learning Session"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
              Roadmap Association
            </label>
            <select
              value={editRoadmapId}
              onChange={(e) => {
                setEditRoadmapId(e.target.value);
                setEditSkillId('');
              }}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs font-semibold"
            >
              <option value="">General Study (No Roadmap)</option>
              {roadmaps.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </div>

          {editRoadmapId && (
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                Skill Association (Optional)
              </label>
              <select
                value={editSkillId}
                onChange={(e) => setEditSkillId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs font-semibold"
              >
                <option value="">Roadmap-Level Focus (No Specific Skill)</option>
                {editSkills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="edit-started-at"
                className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1"
              >
                Start Date & Time
              </label>
              <input
                id="edit-started-at"
                type="datetime-local"
                value={editStartedAt}
                onChange={(e) => setEditStartedAt(e.target.value)}
                required
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs font-semibold"
              />
            </div>
            <div>
              <label
                htmlFor="edit-ended-at"
                className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1"
              >
                End Date & Time
              </label>
              <input
                id="edit-ended-at"
                type="datetime-local"
                value={editEndedAt}
                onChange={(e) => setEditEndedAt(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs font-semibold"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
              Duration (1–720 minutes)
            </label>
            <input
              type="number"
              min={1}
              max={720}
              value={editDuration}
              onChange={(e) => setEditDuration(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
              Notes
            </label>
            <textarea
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              className="w-full h-24 p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditingSession(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default HistoryPage;
