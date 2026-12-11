import React, { useState } from 'react';
import {
  Sparkles,
  Loader2,
  AlertCircle,
  RotateCcw,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  Wand2,
  Clock,
  Target,
  Award,
  X,
} from 'lucide-react';
import { AIRoadmapDraft, AIRoadmapGenerationInput, Roadmap } from '../../types';
import {
  approveAndCreateRoadmap,
  generateAIRoadmapDraft,
  improveAIRoadmapDraft,
} from '../../services/aiRoadmap.service';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

interface AIRoadmapGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (roadmap: Roadmap) => void;
}

type ModalStage = 'input' | 'generating' | 'preview';

const EXAMPLE_GOAL =
  'I want to learn full-stack web development in four months. I already know HTML, CSS, and basic JavaScript. I want to learn React, TypeScript, Node.js, Express, PostgreSQL, Prisma, authentication, testing, and deployment. I can study three hours daily.';

export const AIRoadmapGeneratorModal: React.FC<AIRoadmapGeneratorModalProps> = ({
  isOpen,
  onClose,
  onCreated,
}) => {
  const [stage, setStage] = useState<ModalStage>('input');

  // Input form state
  const [goal, setGoal] = useState('');
  const [currentKnowledge, setCurrentKnowledge] = useState('');
  const [desiredDuration, setDesiredDuration] = useState('');
  const [availableStudyTime, setAvailableStudyTime] = useState('');
  const [learningPreferences, setLearningPreferences] = useState('');
  const [expectedOutcome, setExpectedOutcome] = useState('');

  // Draft & refinement state
  const [draft, setDraft] = useState<AIRoadmapDraft | null>(null);
  const [targetDate, setTargetDate] = useState('');
  const [improveInstructions, setImproveInstructions] = useState('');
  const [improving, setImproving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const resetAll = () => {
    setStage('input');
    setGoal('');
    setCurrentKnowledge('');
    setDesiredDuration('');
    setAvailableStudyTime('');
    setLearningPreferences('');
    setExpectedOutcome('');
    setDraft(null);
    setTargetDate('');
    setImproveInstructions('');
    setImproving(false);
    setSaving(false);
    setError(null);
  };

  const handleDiscard = () => {
    resetAll();
    onClose();
  };

  const buildInputPayload = (): AIRoadmapGenerationInput => ({
    goal: goal.trim(),
    currentKnowledge: currentKnowledge.trim() || undefined,
    desiredDuration: desiredDuration.trim() || undefined,
    availableStudyTime: availableStudyTime.trim() || undefined,
    learningPreferences: learningPreferences.trim() || undefined,
    expectedOutcome: expectedOutcome.trim() || undefined,
  });

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (goal.trim().length < 10) {
      setError('Please describe your learning goal in at least 10 characters.');
      return;
    }

    try {
      setError(null);
      setStage('generating');
      const generated = await generateAIRoadmapDraft(buildInputPayload());
      setDraft(generated);
      if (generated.estimatedDurationWeeks) {
        const estimated = new Date(
          Date.now() + generated.estimatedDurationWeeks * 7 * 24 * 60 * 60 * 1000
        );
        setTargetDate(estimated.toISOString().split('T')[0]);
      } else {
        setTargetDate('');
      }
      setStage('preview');
    } catch (err: any) {
      setError(
        err.response?.data?.message ||
          err.message ||
          'Failed to generate roadmap. Please try again.'
      );
      setStage('input');
    }
  };

  const handleImprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || improveInstructions.trim().length < 3) return;

    try {
      setError(null);
      setImproving(true);
      const revised = await improveAIRoadmapDraft({
        draft,
        instructions: improveInstructions.trim(),
      });
      setDraft(revised);
      setImproveInstructions('');
    } catch (err: any) {
      setError(
        err.response?.data?.message ||
          err.message ||
          'Failed to improve roadmap draft. Please try again.'
      );
    } finally {
      setImproving(false);
    }
  };

  const validateDraftForSave = (candidate: AIRoadmapDraft): string | null => {
    if (!candidate.title.trim()) return 'Roadmap title cannot be empty.';
    if (candidate.categories.length === 0) return 'At least one category is required.';
    for (const cat of candidate.categories) {
      if (!cat.name.trim()) return 'Every category must have a name.';
      if (cat.skills.length === 0) {
        return `Category "${cat.name}" must contain at least one skill.`;
      }
      for (const skill of cat.skills) {
        if (!skill.title.trim()) {
          return `Every skill in "${cat.name}" must have a title.`;
        }
      }
    }
    return null;
  };

  const handleApproveAndSave = async () => {
    if (!draft) return;
    const validationError = validateDraftForSave(draft);
    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      setError(null);
      setSaving(true);
      const created = await approveAndCreateRoadmap(draft, targetDate || undefined);
      resetAll();
      onCreated(created);
    } catch (err: any) {
      setError(
        err.response?.data?.message ||
          err.message ||
          'Failed to save roadmap. Your draft is still preserved.'
      );
    } finally {
      setSaving(false);
    }
  };

  // Draft editing helpers
  const updateCategory = (catIdx: number, patch: Partial<AIRoadmapDraft['categories'][number]>) => {
    if (!draft) return;
    const categories = draft.categories.map((cat, idx) =>
      idx === catIdx ? { ...cat, ...patch } : cat
    );
    setDraft({ ...draft, categories });
  };

  const addCategory = () => {
    if (!draft) return;
    const nextOrder = draft.categories.length + 1;
    setDraft({
      ...draft,
      categories: [
        ...draft.categories,
        {
          name: `New Category ${nextOrder}`,
          description: '',
          order: nextOrder,
          skills: [{ title: 'New Skill', description: '', order: 1, estimatedMinutes: 60 }],
        },
      ],
    });
  };

  const deleteCategory = (catIdx: number) => {
    if (!draft) return;
    const categories = draft.categories
      .filter((_, idx) => idx !== catIdx)
      .map((cat, idx) => ({ ...cat, order: idx + 1 }));
    setDraft({ ...draft, categories });
  };

  const moveCategory = (catIdx: number, direction: -1 | 1) => {
    if (!draft) return;
    const targetIdx = catIdx + direction;
    if (targetIdx < 0 || targetIdx >= draft.categories.length) return;
    const categories = [...draft.categories];
    [categories[catIdx], categories[targetIdx]] = [categories[targetIdx], categories[catIdx]];
    setDraft({
      ...draft,
      categories: categories.map((cat, idx) => ({ ...cat, order: idx + 1 })),
    });
  };

  const addSkill = (catIdx: number) => {
    if (!draft) return;
    const categories = draft.categories.map((cat, idx) => {
      if (idx !== catIdx) return cat;
      const nextOrder = cat.skills.length + 1;
      return {
        ...cat,
        skills: [
          ...cat.skills,
          { title: `New Skill ${nextOrder}`, description: '', order: nextOrder, estimatedMinutes: 60 },
        ],
      };
    });
    setDraft({ ...draft, categories });
  };

  const updateSkill = (
    catIdx: number,
    skillIdx: number,
    patch: Partial<AIRoadmapDraft['categories'][number]['skills'][number]>
  ) => {
    if (!draft) return;
    const categories = draft.categories.map((cat, idx) => {
      if (idx !== catIdx) return cat;
      return {
        ...cat,
        skills: cat.skills.map((skill, sIdx) => (sIdx === skillIdx ? { ...skill, ...patch } : skill)),
      };
    });
    setDraft({ ...draft, categories });
  };

  const deleteSkill = (catIdx: number, skillIdx: number) => {
    if (!draft) return;
    const categories = draft.categories.map((cat, idx) => {
      if (idx !== catIdx) return cat;
      const skills = cat.skills
        .filter((_, sIdx) => sIdx !== skillIdx)
        .map((skill, sIdx) => ({ ...skill, order: sIdx + 1 }));
      return { ...cat, skills };
    });
    setDraft({ ...draft, categories });
  };

  const moveSkill = (catIdx: number, skillIdx: number, direction: -1 | 1) => {
    if (!draft) return;
    const categories = draft.categories.map((cat, idx) => {
      if (idx !== catIdx) return cat;
      const targetIdx = skillIdx + direction;
      if (targetIdx < 0 || targetIdx >= cat.skills.length) return cat;
      const skills = [...cat.skills];
      [skills[skillIdx], skills[targetIdx]] = [skills[targetIdx], skills[skillIdx]];
      return {
        ...cat,
        skills: skills.map((skill, sIdx) => ({ ...skill, order: sIdx + 1 })),
      };
    });
    setDraft({ ...draft, categories });
  };

  const updateListItem = (
    field: 'suggestedMilestones' | 'expectedOutcomes',
    idx: number,
    value: string
  ) => {
    if (!draft) return;
    const updated = draft[field].map((item, i) => (i === idx ? value : item));
    setDraft({ ...draft, [field]: updated });
  };

  const removeListItem = (field: 'suggestedMilestones' | 'expectedOutcomes', idx: number) => {
    if (!draft) return;
    setDraft({ ...draft, [field]: draft[field].filter((_, i) => i !== idx) });
  };

  const addListItem = (field: 'suggestedMilestones' | 'expectedOutcomes') => {
    if (!draft) return;
    setDraft({ ...draft, [field]: [...draft[field], ''] });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
        onClick={stage === 'generating' || saving ? undefined : onClose}
      />

      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-color)] shadow-2xl z-10 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold font-serif text-[var(--text-main)]">
                Proodos AI Roadmap Generator
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                {stage === 'input' && 'Describe your learning goal and constraints to generate a tailored roadmap.'}
                {stage === 'generating' && 'Designing your structured learning plan...'}
                {stage === 'preview' && 'Review, edit, reorder, or refine your draft before saving.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={stage === 'generating' || saving}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-black/5 dark:hover:bg-white/5 hover:text-[var(--text-main)] transition-colors disabled:opacity-40"
            aria-label="Close AI Roadmap Generator"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-[var(--color-brand-brick)]/30 bg-[var(--color-brand-brick)]/10 text-sm text-[var(--color-brand-brick)]">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
              {stage === 'input' && goal.trim().length >= 10 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => handleGenerate()}
                  className="shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                  Retry
                </Button>
              )}
            </div>
          )}

          {stage === 'input' && (
            <form id="ai-roadmap-form" onSubmit={handleGenerate} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-sm font-medium text-[var(--text-main)]">
                    What do you want to learn? *
                  </label>
                  <button
                    type="button"
                    onClick={() => setGoal(EXAMPLE_GOAL)}
                    className="text-xs font-medium text-[var(--primary)] hover:underline"
                  >
                    Use example prompt
                  </button>
                </div>
                <textarea
                  className="w-full h-28 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
                  placeholder="Describe your goal, background, topics, timeline, and daily study time..."
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Current Knowledge (Optional)"
                  placeholder="e.g. HTML, CSS, basic JavaScript"
                  value={currentKnowledge}
                  onChange={(e) => setCurrentKnowledge(e.target.value)}
                />
                <Input
                  label="Desired Duration (Optional)"
                  placeholder="e.g. 4 months, 12 weeks"
                  value={desiredDuration}
                  onChange={(e) => setDesiredDuration(e.target.value)}
                />
                <Input
                  label="Available Study Time (Optional)"
                  placeholder="e.g. 3 hours daily, 10 hours/week"
                  value={availableStudyTime}
                  onChange={(e) => setAvailableStudyTime(e.target.value)}
                />
                <Input
                  label="Learning Preferences (Optional)"
                  placeholder="e.g. Project-based, documentation + exercises"
                  value={learningPreferences}
                  onChange={(e) => setLearningPreferences(e.target.value)}
                />
              </div>

              <Input
                label="Expected Outcome (Optional)"
                placeholder="e.g. Build and deploy a tested full-stack web app"
                value={expectedOutcome}
                onChange={(e) => setExpectedOutcome(e.target.value)}
              />
            </form>
          )}

          {stage === 'generating' && (
            <div className="py-16 flex flex-col items-center justify-center text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center">
                <Loader2 className="w-7 h-7 animate-spin" />
              </div>
              <div>
                <h4 className="text-base font-bold font-serif text-[var(--text-main)]">
                  Generating Your Learning Roadmap
                </h4>
                <p className="text-xs text-[var(--text-muted)] mt-1 max-w-md">
                  Structuring categories, ordering skills from fundamentals to mastery, and estimating study durations...
                </p>
              </div>
            </div>
          )}

          {stage === 'preview' && draft && (
            <div className="space-y-6">
              {/* Top Metadata */}
              <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)]/50 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <Input
                      label="Roadmap Title *"
                      value={draft.title}
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    />
                  </div>
                  <Input
                    label="Daily Target (Minutes)"
                    type="number"
                    min={5}
                    max={720}
                    value={draft.dailyTargetMinutes}
                    onChange={(e) =>
                      setDraft({ ...draft, dailyTargetMinutes: Number(e.target.value) || 30 })
                    }
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1.5 text-[var(--text-main)]">
                    Description
                  </label>
                  <textarea
                    className="w-full h-20 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="Target Completion Date (Optional)"
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                  />
                  {draft.estimatedDurationWeeks && (
                    <div className="flex items-end pb-2 text-xs text-[var(--text-muted)]">
                      <Clock className="w-4 h-4 mr-1.5 text-[var(--primary)]" />
                      AI estimated duration: ~{draft.estimatedDurationWeeks} weeks
                    </div>
                  )}
                </div>
              </div>

              {/* Milestones & Outcomes */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-[var(--border-color)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--primary)] flex items-center gap-1.5">
                      <Target className="w-3.5 h-3.5" />
                      Suggested Milestones
                    </span>
                    <button
                      type="button"
                      onClick={() => addListItem('suggestedMilestones')}
                      className="text-xs text-[var(--primary)] hover:underline flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  </div>
                  <div className="space-y-2">
                    {draft.suggestedMilestones.map((milestone, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          className="flex-1 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                          value={milestone}
                          onChange={(e) =>
                            updateListItem('suggestedMilestones', idx, e.target.value)
                          }
                        />
                        <button
                          type="button"
                          onClick={() => removeListItem('suggestedMilestones', idx)}
                          className="p-1 text-[var(--color-brand-brick)] hover:bg-[var(--color-brand-brick)]/10 rounded"
                          aria-label="Remove milestone"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-[var(--border-color)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--accent)] flex items-center gap-1.5">
                      <Award className="w-3.5 h-3.5" />
                      Expected Outcomes
                    </span>
                    <button
                      type="button"
                      onClick={() => addListItem('expectedOutcomes')}
                      className="text-xs text-[var(--primary)] hover:underline flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  </div>
                  <div className="space-y-2">
                    {draft.expectedOutcomes.map((outcome, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          className="flex-1 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                          value={outcome}
                          onChange={(e) => updateListItem('expectedOutcomes', idx, e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => removeListItem('expectedOutcomes', idx)}
                          className="p-1 text-[var(--color-brand-brick)] hover:bg-[var(--color-brand-brick)]/10 rounded"
                          aria-label="Remove outcome"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* AI Refinement Bar */}
              <form
                onSubmit={handleImprove}
                className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--primary)]/5 flex flex-col sm:flex-row gap-2.5"
              >
                <input
                  type="text"
                  className="flex-1 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
                  placeholder="Ask AI to refine this draft (e.g. 'Add a testing category with Jest and Playwright')..."
                  value={improveInstructions}
                  onChange={(e) => setImproveInstructions(e.target.value)}
                  disabled={improving}
                />
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  disabled={improving || improveInstructions.trim().length < 3}
                  className="shrink-0"
                >
                  {improving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                      Refining...
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-3.5 h-3.5 mr-1.5" />
                      Refine with AI
                    </>
                  )}
                </Button>
              </form>

              {/* Categories & Skills */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Categories & Skills ({draft.categories.length})
                  </h4>
                  <Button type="button" size="sm" variant="outline" onClick={addCategory}>
                    <Plus className="w-3.5 h-3.5 mr-1.5" />
                    Add Category
                  </Button>
                </div>

                {draft.categories.map((category, catIdx) => (
                  <div
                    key={catIdx}
                    className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                      <div className="flex items-center gap-2 flex-1">
                        <span className="text-xs font-bold px-2 py-1 rounded bg-[var(--primary)]/10 text-[var(--primary)]">
                          #{catIdx + 1}
                        </span>
                        <input
                          className="flex-1 font-semibold text-sm rounded-md border border-[var(--border-color)] bg-[var(--bg-main)]/40 px-2.5 py-1.5"
                          value={category.name}
                          onChange={(e) => updateCategory(catIdx, { name: e.target.value })}
                          placeholder="Category name"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveCategory(catIdx, -1)}
                          disabled={catIdx === 0}
                          className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30"
                          title="Move category up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveCategory(catIdx, 1)}
                          disabled={catIdx === draft.categories.length - 1}
                          className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30"
                          title="Move category down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteCategory(catIdx)}
                          className="p-1.5 rounded text-[var(--color-brand-brick)] hover:bg-[var(--color-brand-brick)]/10"
                          title="Delete category"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <input
                      className="w-full text-xs rounded-md border border-[var(--border-color)] bg-[var(--bg-main)]/20 px-2.5 py-1.5 text-[var(--text-muted)]"
                      value={category.description || ''}
                      onChange={(e) => updateCategory(catIdx, { description: e.target.value })}
                      placeholder="Category description (optional)"
                    />

                    {/* Skills inside category */}
                    <div className="space-y-2 pl-2 border-l-2 border-[var(--border-color)]">
                      {category.skills.map((skill, skillIdx) => (
                        <div
                          key={skillIdx}
                          className="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-lg bg-[var(--bg-main)]/40 border border-[var(--border-color)]/60"
                        >
                          <span className="text-[11px] font-semibold text-[var(--text-muted)] w-8">
                            {catIdx + 1}.{skillIdx + 1}
                          </span>
                          <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              className="sm:col-span-2 text-xs font-medium rounded border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1.5"
                              value={skill.title}
                              onChange={(e) =>
                                updateSkill(catIdx, skillIdx, { title: e.target.value })
                              }
                              placeholder="Skill title"
                            />
                            <input
                              type="number"
                              min={5}
                              max={6000}
                              className="text-xs rounded border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1.5"
                              value={skill.estimatedMinutes ?? ''}
                              onChange={(e) =>
                                updateSkill(catIdx, skillIdx, {
                                  estimatedMinutes: e.target.value
                                    ? Number(e.target.value)
                                    : undefined,
                                })
                              }
                              placeholder="Est. mins"
                            />
                            <input
                              className="sm:col-span-3 text-xs rounded border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-muted)]"
                              value={skill.description || ''}
                              onChange={(e) =>
                                updateSkill(catIdx, skillIdx, { description: e.target.value })
                              }
                              placeholder="Skill description (optional)"
                            />
                          </div>
                          <div className="flex items-center gap-1 self-end sm:self-center">
                            <button
                              type="button"
                              onClick={() => moveSkill(catIdx, skillIdx, -1)}
                              disabled={skillIdx === 0}
                              className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30"
                              title="Move skill up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveSkill(catIdx, skillIdx, 1)}
                              disabled={skillIdx === category.skills.length - 1}
                              className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30"
                              title="Move skill down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteSkill(catIdx, skillIdx)}
                              className="p-1 rounded text-[var(--color-brand-brick)] hover:bg-[var(--color-brand-brick)]/10"
                              title="Delete skill"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={() => addSkill(catIdx)}
                        className="text-xs font-medium text-[var(--primary)] hover:underline flex items-center gap-1 pt-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Skill to {category.name || 'Category'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {error && stage === 'preview' && (
          <div className="px-6 py-2.5 border-t border-[var(--color-brand-brick)]/30 bg-[var(--color-brand-brick)]/10 text-xs text-[var(--color-brand-brick)] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-[var(--border-color)] bg-[var(--bg-main)]/40">
          {stage === 'input' && (
            <>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" form="ai-roadmap-form">
                <Sparkles className="w-4 h-4 mr-2" />
                Generate Roadmap
              </Button>
            </>
          )}

          {stage === 'generating' && (
            <div className="w-full flex justify-end">
              <Button type="button" variant="outline" disabled>
                Generating...
              </Button>
            </div>
          )}

          {stage === 'preview' && (
            <>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleDiscard}
                  disabled={saving || improving}
                  className="text-[var(--color-brand-brick)]"
                >
                  Discard Draft
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStage('input')}
                  disabled={saving || improving}
                >
                  Continue Editing Prompt
                </Button>
              </div>
              <Button
                type="button"
                onClick={handleApproveAndSave}
                disabled={saving || improving}
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Saving Roadmap...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    Approve and Create Roadmap
                  </>
                )}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
