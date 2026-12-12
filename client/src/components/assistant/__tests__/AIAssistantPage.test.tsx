import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AIAssistantPage from '../../../pages/AIAssistantPage';
import * as assistantService from '../../../services/aiAssistant.service';
import api from '../../../services/api';

vi.mock('../../../services/api', () => ({
  default: {
    get: vi.fn(),
  },
}));

vi.mock('../../../services/aiAssistant.service', () => ({
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  updateConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendConversationMessage: vi.fn(),
}));

describe('AIAssistantPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
    vi.mocked(api.get).mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            id: 'roadmap-1',
            userId: 'user-1',
            title: 'Backend Mastery',
            dailyTargetMinutes: 45,
            status: 'ACTIVE',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            categories: [],
          },
        ],
      },
    });
  });

  it('renders empty state, creates conversation on first message, and copies assistant reply', async () => {
    vi.mocked(assistantService.listConversations).mockResolvedValue([]);
    vi.mocked(assistantService.createConversation).mockResolvedValue({
      id: 'conv-1',
      userId: 'user-1',
      roadmapId: null,
      title: 'New Conversation',
      isTitleCustom: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      _count: { messages: 0 },
    });
    vi.mocked(assistantService.getConversation).mockResolvedValue({
      id: 'conv-1',
      userId: 'user-1',
      roadmapId: null,
      title: 'New Conversation',
      isTitleCustom: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
    });
    vi.mocked(assistantService.sendConversationMessage).mockResolvedValue({
      userMessage: {
        id: 'm1',
        conversationId: 'conv-1',
        role: 'USER',
        status: 'COMPLETED',
        content: 'What is Prisma?',
        clientMessageId: 'cid-1',
        createdAt: new Date().toISOString(),
      },
      assistantMessage: {
        id: 'm2',
        conversationId: 'conv-1',
        role: 'ASSISTANT',
        status: 'COMPLETED',
        content: 'Prisma is a type-safe ORM for Node.js and TypeScript.',
        createdAt: new Date().toISOString(),
      },
      conversation: {
        id: 'conv-1',
        userId: 'user-1',
        roadmapId: null,
        title: 'What is Prisma?',
        isTitleCustom: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    render(<AIAssistantPage />);

    expect(await screen.findByText('Proodos AI Learning Assistant')).toBeInTheDocument();

    const input = screen.getByLabelText('Message input');
    fireEvent.change(input, { target: { value: 'What is Prisma?' } });
    fireEvent.click(screen.getByLabelText('Send message'));

    expect(
      await screen.findByText('Prisma is a type-safe ORM for Node.js and TypeScript.')
    ).toBeInTheDocument();

    const copyButtons = screen.getAllByLabelText('Copy message');
    fireEvent.click(copyButtons[1]);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'Prisma is a type-safe ORM for Node.js and TypeScript.'
    );
  });

  it('shows error state on failure and retries with the same clientMessageId without duplicating user message', async () => {
    const conv = {
      id: 'conv-1',
      userId: 'user-1',
      roadmapId: null,
      title: 'Study Chat',
      isTitleCustom: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    vi.mocked(assistantService.listConversations).mockResolvedValue([conv]);
    vi.mocked(assistantService.getConversation).mockResolvedValue({
      ...conv,
      messages: [],
    });

    vi.mocked(assistantService.sendConversationMessage)
      .mockRejectedValueOnce({
        response: { data: { message: 'OpenAI request timed out. Please try again.' } },
      })
      .mockResolvedValueOnce({
        userMessage: {
          id: 'm1',
          conversationId: 'conv-1',
          role: 'USER',
          status: 'COMPLETED',
          content: 'Explain indexes',
          clientMessageId: 'cid-same',
          createdAt: new Date().toISOString(),
        },
        assistantMessage: {
          id: 'm2',
          conversationId: 'conv-1',
          role: 'ASSISTANT',
          status: 'COMPLETED',
          content: 'Indexes speed up lookups.',
          createdAt: new Date().toISOString(),
        },
        conversation: conv,
      });

    render(<AIAssistantPage />);
    await screen.findByRole('heading', { name: 'Study Chat' });
    await waitFor(() => {
      expect(screen.getByLabelText('Message input')).not.toBeDisabled();
    });

    fireEvent.change(screen.getByLabelText('Message input'), {
      target: { value: 'Explain indexes' },
    });
    fireEvent.click(screen.getByLabelText('Send message'));

    expect(
      await screen.findByText('OpenAI request timed out. Please try again.')
    ).toBeInTheDocument();
    expect(screen.getAllByText('Explain indexes')).toHaveLength(1);

    const firstClientMsgId =
      vi.mocked(assistantService.sendConversationMessage).mock.calls[0][1].clientMessageId;

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByText('Indexes speed up lookups.')).toBeInTheDocument();
    expect(screen.getAllByText('Explain indexes')).toHaveLength(1);

    const secondClientMsgId =
      vi.mocked(assistantService.sendConversationMessage).mock.calls[1][1].clientMessageId;
    expect(secondClientMsgId).toBe(firstClientMsgId);
  });

  it('supports renaming, deleting, and selecting roadmap context', async () => {
    const conv = {
      id: 'conv-1',
      userId: 'user-1',
      roadmapId: null,
      title: 'Original Title',
      isTitleCustom: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    vi.mocked(assistantService.listConversations).mockResolvedValue([conv]);
    vi.mocked(assistantService.getConversation).mockResolvedValue({
      ...conv,
      messages: [],
    });
    vi.mocked(assistantService.updateConversation)
      .mockResolvedValueOnce({
        ...conv,
        roadmapId: 'roadmap-1',
      })
      .mockResolvedValueOnce({
        ...conv,
        title: 'Renamed Title',
        isTitleCustom: true,
      });
    vi.mocked(assistantService.deleteConversation).mockResolvedValue(undefined);

    render(<AIAssistantPage />);
    await screen.findByRole('heading', { name: 'Original Title' });

    // Select roadmap context
    fireEvent.change(screen.getByLabelText('Roadmap context'), {
      target: { value: 'roadmap-1' },
    });
    await waitFor(() => {
      expect(assistantService.updateConversation).toHaveBeenCalledWith('conv-1', {
        roadmapId: 'roadmap-1',
      });
    });

    // Rename
    fireEvent.click(screen.getByLabelText('Rename Original Title'));
    const renameInput = screen.getByLabelText('Rename conversation');
    fireEvent.change(renameInput, { target: { value: 'Renamed Title' } });
    fireEvent.click(screen.getByLabelText('Save title'));

    expect(
      await screen.findByRole('heading', { name: 'Renamed Title' })
    ).toBeInTheDocument();

    // Delete
    fireEvent.click(screen.getByLabelText('Delete Renamed Title'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(assistantService.deleteConversation).toHaveBeenCalledWith('conv-1');
    });
  });

  it('handles 409 pending-duplicate response clearly and allows safe retry', async () => {
    const conv = {
      id: 'conv-1',
      userId: 'user-1',
      roadmapId: null,
      title: 'Conflict Chat',
      isTitleCustom: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    vi.mocked(assistantService.listConversations).mockResolvedValue([conv]);
    vi.mocked(assistantService.getConversation).mockResolvedValue({
      ...conv,
      messages: [],
    });

    vi.mocked(assistantService.sendConversationMessage)
      .mockRejectedValueOnce({
        response: {
          status: 409,
          data: { message: 'This message is already being processed. Please wait.' },
        },
      })
      .mockResolvedValueOnce({
        userMessage: {
          id: 'm1',
          conversationId: 'conv-1',
          role: 'USER',
          status: 'COMPLETED',
          content: 'Check status',
          clientMessageId: 'cid-409',
          createdAt: new Date().toISOString(),
        },
        assistantMessage: {
          id: 'm2',
          conversationId: 'conv-1',
          role: 'ASSISTANT',
          status: 'COMPLETED',
          content: 'Replayed response.',
          createdAt: new Date().toISOString(),
        },
        conversation: conv,
      });

    render(<AIAssistantPage />);
    await screen.findByRole('heading', { name: 'Conflict Chat' });
    await waitFor(() => {
      expect(screen.getByLabelText('Message input')).not.toBeDisabled();
    });

    fireEvent.change(screen.getByLabelText('Message input'), {
      target: { value: 'Check status' },
    });
    fireEvent.click(screen.getByLabelText('Send message'));

    expect(
      await screen.findByText('This message is already being processed. Please wait.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/Failed to get reply/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('Replayed response.')).toBeInTheDocument();
    expect(screen.getAllByText('Check status')).toHaveLength(1);
  });
});
