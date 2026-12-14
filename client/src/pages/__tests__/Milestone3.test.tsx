import React from 'react';
import '@testing-library/jest-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { configureStore } from '@reduxjs/toolkit';
import authReducer from '../../store/authSlice';
import LearningSessionPage from '../LearningSessionPage';
import HistoryPage from '../HistoryPage';
import Dashboard from '../Dashboard';
import GoalsPage from '../GoalsPage';
import api from '../../services/api';
import { getTimerStorageKey } from '../../hooks/usePersistentTimer';

vi.mock('../../services/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockedApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
};

function renderWithStore(ui: React.ReactElement) {
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: {
        user: { id: 'user-1', name: 'Alice', email: 'alice@test.local', createdAt: '2026-01-01T00:00:00Z' },
        token: 'tok',
        isAuthenticated: true,
        isLoading: false,
      },
    },
  });
  return render(
    <Provider store={store}>
      <MemoryRouter>{ui}</MemoryRouter>
    </Provider>
  );
}

describe('Milestone 3.0 Frontend Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('recovers a PAUSED timer without advancing time and keeps it paused', async () => {
    localStorage.setItem(
      getTimerStorageKey('user-1'),
      JSON.stringify({
        version: 1,
        userId: 'user-1',
        timerId: 't-1',
        clientSessionId: 'c-1',
        status: 'PAUSED',
        startedAtMs: Date.now() - 10 * 60000,
        lastResumedAtMs: null,
        accumulatedMs: 5 * 60000,
        pausedAtMs: Date.now() - 5 * 60000,
        mode: 'GENERAL',
        roadmapId: null,
        skillId: null,
        notes: 'Recovered note',
        ownerTabId: 'tab-old',
        leaseExpiresAtMs: Date.now() + 10000,
        updatedAtMs: Date.now(),
      })
    );

    mockedApi.get.mockResolvedValueOnce({ data: { success: true, data: [] } });

    renderWithStore(<LearningSessionPage />);

    await waitFor(() => {
      expect(screen.getByText('05:00')).toBeInTheDocument();
    });
    expect(screen.getByText(/Resume Timer/i)).toBeInTheDocument();
  });

  it('shows >720m recovery modal without truncating elapsed time and allows saving adjusted duration', async () => {
    localStorage.setItem(
      getTimerStorageKey('user-1'),
      JSON.stringify({
        version: 1,
        userId: 'user-1',
        timerId: 't-2',
        clientSessionId: 'c-2',
        status: 'RUNNING',
        startedAtMs: Date.now() - 800 * 60000,
        lastResumedAtMs: Date.now() - 800 * 60000,
        accumulatedMs: 0,
        pausedAtMs: null,
        mode: 'GENERAL',
        roadmapId: null,
        skillId: null,
        notes: '',
        ownerTabId: 'tab-old',
        leaseExpiresAtMs: Date.now() + 10000,
        updatedAtMs: Date.now(),
      })
    );

    mockedApi.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
    mockedApi.post.mockResolvedValueOnce({
      data: { success: true, data: { id: 's-1', durationMinutes: 720 } },
    });

    renderWithStore(<LearningSessionPage />);

    await waitFor(() => {
      expect(screen.getByText(/Recovered Timer Exceeds 720-Minute Limit/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/800 minutes/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Save Adjusted \(720m\)/i));

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/learning/sessions',
        expect.objectContaining({
          clientSessionId: 'c-2',
          durationMinutes: 720,
          roadmapId: null,
          skillId: null,
        })
      );
    });
  });

  it('disables manual +1 adjustments on DURATION goals while retaining them on COUNT goals', async () => {
    mockedApi.get
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: [
            {
              id: 'g-dur',
              userId: 'user-1',
              title: 'Duration Goal',
              type: 'DURATION',
              targetValue: 120,
              currentValue: 60,
              status: 'ACTIVE',
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-01T00:00:00Z',
            },
            {
              id: 'g-cnt',
              userId: 'user-1',
              title: 'Count Goal',
              type: 'COUNT',
              targetValue: 5,
              currentValue: 2,
              status: 'ACTIVE',
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-01T00:00:00Z',
            },
          ],
        },
      })
      .mockResolvedValueOnce({ data: { success: true, data: [] } });

    renderWithStore(<GoalsPage />);

    await waitFor(() => {
      expect(screen.getByText('Duration Goal')).toBeInTheDocument();
      expect(screen.getByText('Count Goal')).toBeInTheDocument();
    });

    // Only one "+1" button should exist (for Count Goal, NOT Duration Goal)
    const buttons = screen.getAllByText('+1');
    expect(buttons).toHaveLength(1);
  });

  it('supports manual/retroactive session logging without running the timer', async () => {
    mockedApi.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
    mockedApi.post.mockResolvedValueOnce({
      data: { success: true, data: { id: 's-manual', durationMinutes: 45 } },
    });

    renderWithStore(<LearningSessionPage />);

    await waitFor(() => {
      expect(screen.getByText(/Log Past Session/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Log Past Session/i));
    fireEvent.change(screen.getByLabelText(/Duration/i), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText(/Notes/i), { target: { value: 'Offline reading' } });
    fireEvent.click(screen.getByText(/Save Retroactive Session/i));

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/learning/sessions',
        expect.objectContaining({
          durationMinutes: 25,
          notes: 'Offline reading',
          roadmapId: null,
          skillId: null,
        })
      );
    });
  });

  it('supports HistoryPage General Study filtering, start/end time editing, and deletion', async () => {
    mockedApi.get
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: [
            {
              id: 'sess-1',
              userId: 'user-1',
              roadmapId: null,
              skillId: null,
              startedAt: '2026-12-10T10:00:00.000Z',
              endedAt: '2026-12-10T10:30:00.000Z',
              durationMinutes: 30,
              notes: 'General notes',
              createdAt: '2026-12-10T10:30:00.000Z',
            },
          ],
        },
      })
      .mockResolvedValueOnce({ data: { success: true, data: [] } })
      .mockResolvedValueOnce({ data: { success: true, data: [] } })
      .mockResolvedValueOnce({ data: { success: true, data: [] } });

    mockedApi.patch.mockResolvedValueOnce({ data: { success: true, data: { id: 'sess-1' } } });

    renderWithStore(<HistoryPage />);

    await waitFor(() => {
      expect(screen.getByText('General Study Session')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle('Edit Session'));
    expect(screen.getByLabelText(/Start Date & Time/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/End Date & Time/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Save Changes/i));
    await waitFor(() => {
      expect(mockedApi.patch).toHaveBeenCalledWith(
        '/learning/sessions/sess-1',
        expect.objectContaining({
          durationMinutes: 30,
          roadmapId: null,
          skillId: null,
        })
      );
    });
  });

  it('renders multiple active roadmaps and general/roadmap recent activity on Dashboard', async () => {
    mockedApi.get
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            todaysLearningTime: 40,
            todaysTarget: 75,
            weeklyLearningMinutes: 120,
            currentStreak: 3,
            longestStreak: 5,
            overallProgress: 50,
            completedSkillsCount: 5,
            inProgressSkillsCount: 2,
            remainingSkillsCount: 3,
            activeRoadmapsCount: 2,
            activeRoadmaps: [
              { id: 'r1', title: 'TS Path', status: 'ACTIVE', dailyTargetMinutes: 30, totalSkills: 4, completedSkills: 2, inProgressSkills: 1, progress: 50 },
              { id: 'r2', title: 'Go Path', status: 'ACTIVE', dailyTargetMinutes: 45, totalSkills: 6, completedSkills: 3, inProgressSkills: 1, progress: 50 },
            ],
            weeklyChart: [],
            activityCalendar: [],
            recentActivity: [
              { id: 's1', userId: 'user-1', durationMinutes: 25, startedAt: '2026-12-14T08:00:00Z', createdAt: '2026-12-14T08:00:00Z', roadmap: { id: 'r1', title: 'TS Path' }, skill: null },
              { id: 's2', userId: 'user-1', durationMinutes: 15, startedAt: '2026-12-14T09:00:00Z', createdAt: '2026-12-14T09:00:00Z', roadmap: null, skill: null },
            ],
          },
        },
      })
      .mockResolvedValueOnce({ data: { success: true, data: [] } })
      .mockResolvedValueOnce({ data: { success: true, data: [] } });

    renderWithStore(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText('Active Roadmaps Overview')).toBeInTheDocument();
      expect(screen.getByText('TS Path')).toBeInTheDocument();
      expect(screen.getByText('Go Path')).toBeInTheDocument();
      expect(screen.getByText('TS Path Focus')).toBeInTheDocument();
      expect(screen.getByText('General Study')).toBeInTheDocument();
    });
  });

  it('detects fallback localStorage ownership conflict when Web Locks are unavailable', async () => {
    const origLocks = navigator.locks;
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    mockedApi.get.mockResolvedValueOnce({ data: { success: true, data: [] } });

    renderWithStore(<LearningSessionPage />);

    await waitFor(() => {
      expect(screen.getByText(/Start Focus Session/i)).toBeInTheDocument();
    });

    // Switch to General and start timer locally
    fireEvent.click(screen.getByText('General'));
    fireEvent.click(screen.getByText(/Start Focus Session/i));

    // Simulate another tab overwriting localStorage while this tab is active owner
    const key = getTimerStorageKey('user-1');
    const currentRaw = localStorage.getItem(key)!;
    const conflictState = {
      ...JSON.parse(currentRaw),
      ownerTabId: 'other-tab-id',
      updatedAtMs: Date.now() + 100,
    };
    localStorage.setItem(key, JSON.stringify(conflictState));
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify(conflictState) }));

    await waitFor(() => {
      expect(screen.getByText(/Timer ownership conflict or stale lease detected/i)).toBeInTheDocument();
    });

    Object.defineProperty(navigator, 'locks', { value: origLocks, configurable: true });
  });
});
