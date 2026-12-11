import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { AIRoadmapGeneratorModal } from '../AIRoadmapGeneratorModal';
import * as aiService from '../../../services/aiRoadmap.service';
import { AIRoadmapDraft, Roadmap } from '../../../types';

vi.mock('../../../services/aiRoadmap.service', () => ({
  generateAIRoadmapDraft: vi.fn(),
  improveAIRoadmapDraft: vi.fn(),
  approveAndCreateRoadmap: vi.fn(),
}));

const mockedGenerate = vi.mocked(aiService.generateAIRoadmapDraft);
const mockedImprove = vi.mocked(aiService.improveAIRoadmapDraft);
const mockedApprove = vi.mocked(aiService.approveAndCreateRoadmap);

function makeDraft(): AIRoadmapDraft {
  return {
    title: 'TypeScript Full-Stack',
    description: 'Four-month structured learning plan.',
    dailyTargetMinutes: 180,
    estimatedDurationWeeks: 16,
    suggestedMilestones: ['Complete React UI', 'Deploy Express + Prisma API'],
    expectedOutcomes: ['Build and test full-stack apps'],
    categories: [
      {
        name: 'Frontend',
        description: 'React & TypeScript',
        order: 1,
        skills: [
          { title: 'React Hooks', description: 'State and effects', order: 1, estimatedMinutes: 120 },
        ],
      },
    ],
  };
}

describe('AIRoadmapGeneratorModal', () => {
  const onClose = vi.fn();
  const onCreated = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows error on generation failure and allows retrying', async () => {
    mockedGenerate.mockRejectedValueOnce(new Error('Provider temporarily unavailable'));
    mockedGenerate.mockResolvedValueOnce(makeDraft());

    render(<AIRoadmapGeneratorModal isOpen={true} onClose={onClose} onCreated={onCreated} />);

    const goalInput = screen.getByPlaceholderText(/Describe your goal/i);
    fireEvent.change(goalInput, {
      target: { value: 'Learn full-stack TypeScript web development in four months.' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Generate Roadmap/i }));

    await waitFor(() => {
      expect(screen.getByText(/Provider temporarily unavailable/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('TypeScript Full-Stack')).toBeInTheDocument();
    });
  });

  it('allows editing title, adding a skill, refining with AI, and approving to save', async () => {
    const initialDraft = makeDraft();
    const refinedDraft = makeDraft();
    refinedDraft.categories[0].skills.push({
      title: 'Vitest Testing',
      description: 'Unit and component tests',
      order: 2,
      estimatedMinutes: 90,
    });

    const savedRoadmap = {
      id: 'roadmap-saved-1',
      userId: 'user-1',
      title: 'Custom Edited Title',
      dailyTargetMinutes: 180,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      categories: [],
    } as Roadmap;

    mockedGenerate.mockResolvedValueOnce(initialDraft);
    mockedImprove.mockResolvedValueOnce(refinedDraft);
    mockedApprove.mockResolvedValueOnce(savedRoadmap);

    render(<AIRoadmapGeneratorModal isOpen={true} onClose={onClose} onCreated={onCreated} />);

    fireEvent.change(screen.getByPlaceholderText(/Describe your goal/i), {
      target: { value: 'Learn full-stack TypeScript web development in four months.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Generate Roadmap/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('TypeScript Full-Stack')).toBeInTheDocument();
    });

    // Refine with AI
    const refineInput = screen.getByPlaceholderText(/Ask AI to refine this draft/i);
    fireEvent.change(refineInput, { target: { value: 'Add Vitest Testing to Frontend.' } });
    fireEvent.click(screen.getByRole('button', { name: /Refine with AI/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Vitest Testing')).toBeInTheDocument();
    });

    // Edit title manually
    const titleInput = screen.getByDisplayValue('TypeScript Full-Stack');
    fireEvent.change(titleInput, { target: { value: 'Custom Edited Title' } });

    // Approve & save
    fireEvent.click(screen.getByRole('button', { name: /Approve and Create Roadmap/i }));

    await waitFor(() => {
      expect(mockedApprove).toHaveBeenCalledTimes(1);
      expect(mockedApprove.mock.calls[0][0].title).toBe('Custom Edited Title');
      expect(onCreated).toHaveBeenCalledWith(savedRoadmap);
    });
  });

  it('discards draft without calling approveAndCreateRoadmap', async () => {
    mockedGenerate.mockResolvedValueOnce(makeDraft());

    render(<AIRoadmapGeneratorModal isOpen={true} onClose={onClose} onCreated={onCreated} />);

    fireEvent.change(screen.getByPlaceholderText(/Describe your goal/i), {
      target: { value: 'Learn full-stack TypeScript web development in four months.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Generate Roadmap/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('TypeScript Full-Stack')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Discard Draft/i }));

    expect(mockedApprove).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
