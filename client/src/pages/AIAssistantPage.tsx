import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Map as MapIcon, PanelLeft } from 'lucide-react';
import api from '../services/api';
import {
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  sendConversationMessage,
  updateConversation,
} from '../services/aiAssistant.service';
import {
  AssistantMessage,
  ConversationSummary,
  Roadmap,
} from '../types';
import { ConversationSidebar } from '../components/assistant/ConversationSidebar';
import { ChatThread } from '../components/assistant/ChatThread';
import { MessageInput } from '../components/assistant/MessageInput';

function generateClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function extractApiError(err: unknown): string {
  const axiosErr = err as { response?: { data?: { message?: string } }; message?: string };
  return (
    axiosErr?.response?.data?.message ||
    axiosErr?.message ||
    'Failed to get a response from the AI assistant. Please try again.'
  );
}

interface PendingRetry {
  conversationId: string;
  content: string;
  clientMessageId: string;
  roadmapId?: string | null;
}

export const AIAssistantPage: React.FC = () => {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [roadmaps, setRoadmaps] = useState<Roadmap[]>([]);
  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState<PendingRetry | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const activeIdRef = useRef<string | null>(null);
  const skipNextLoadIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  useEffect(() => {
    let mounted = true;
    const loadInitial = async () => {
      setIsLoadingList(true);
      try {
        const [convList, roadmapRes] = await Promise.all([
          listConversations(),
          api.get<{ success: boolean; data: Roadmap[] }>('/roadmaps').catch(() => null),
        ]);
        if (!mounted) return;
        setConversations(convList);
        if (roadmapRes?.data?.data) {
          setRoadmaps(roadmapRes.data.data);
        }
        if (convList.length > 0) {
          setActiveId(convList[0].id);
          setSelectedRoadmapId(convList[0].roadmapId ?? null);
        }
      } catch (err) {
        if (mounted) setErrorMessage(extractApiError(err));
      } finally {
        if (mounted) setIsLoadingList(false);
      }
    };
    loadInitial();
    return () => {
      mounted = false;
    };
  }, []);

  const loadConversationMessages = useCallback(async (id: string) => {
    setIsLoadingMessages(true);
    setErrorMessage(null);
    setPendingRetry(null);
    try {
      const detail = await getConversation(id);
      if (activeIdRef.current !== id) return;
      setMessages(detail.messages);
      setSelectedRoadmapId(detail.roadmapId ?? null);
    } catch (err) {
      if (activeIdRef.current !== id) return;
      setErrorMessage(extractApiError(err));
    } finally {
      if (activeIdRef.current === id) {
        setIsLoadingMessages(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    if (skipNextLoadIdRef.current === activeId) {
      skipNextLoadIdRef.current = null;
      return;
    }
    loadConversationMessages(activeId);
  }, [activeId, loadConversationMessages]);

  const handleCreateNew = async () => {
    setErrorMessage(null);
    setPendingRetry(null);
    try {
      const created = await createConversation({ roadmapId: selectedRoadmapId });
      skipNextLoadIdRef.current = created.id;
      setConversations((prev) => [created, ...prev]);
      setActiveId(created.id);
      setMessages([]);
    } catch (err) {
      setErrorMessage(extractApiError(err));
    }
  };

  const handleRename = async (id: string, title: string) => {
    const updated = await updateConversation(id, { title });
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, ...updated } : c)));
  };

  const handleDelete = async (id: string) => {
    await deleteConversation(id);
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (activeId === id) {
        const nextId = remaining[0]?.id ?? null;
        setActiveId(nextId);
        if (!nextId) {
          setMessages([]);
        }
      }
      return remaining;
    });
  };

  const handleRoadmapChange = async (nextRoadmapId: string) => {
    const normalized = nextRoadmapId || null;
    setSelectedRoadmapId(normalized);
    if (!activeId) return;
    try {
      const updated = await updateConversation(activeId, { roadmapId: normalized });
      setConversations((prev) => prev.map((c) => (c.id === activeId ? { ...c, ...updated } : c)));
    } catch (err) {
      setErrorMessage(extractApiError(err));
    }
  };

  const executeSend = async (params: {
    conversationId: string;
    content: string;
    clientMessageId: string;
    roadmapId?: string | null;
    isRetry?: boolean;
  }) => {
    setIsSending(true);
    setErrorMessage(null);

    if (!params.isRetry) {
      const optimisticUserMsg: AssistantMessage = {
        id: `temp-${params.clientMessageId}`,
        conversationId: params.conversationId,
        role: 'USER',
        status: 'PENDING',
        content: params.content,
        clientMessageId: params.clientMessageId,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUserMsg]);
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === params.clientMessageId ? { ...m, status: 'PENDING' } : m
        )
      );
    }

    try {
      const res = await sendConversationMessage(params.conversationId, {
        content: params.content,
        clientMessageId: params.clientMessageId,
        roadmapId: params.roadmapId,
      });

      setMessages((prev) => {
        const withoutOptimistic = prev.filter(
          (m) =>
            m.id !== `temp-${params.clientMessageId}` &&
            m.clientMessageId !== params.clientMessageId
        );
        return [...withoutOptimistic, res.userMessage, res.assistantMessage];
      });

      setConversations((prev) => {
        const rest = prev.filter((c) => c.id !== res.conversation.id);
        return [res.conversation, ...rest];
      });
      setPendingRetry(null);
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === params.clientMessageId
            ? { ...m, status: status === 409 ? 'PENDING' : 'FAILED' }
            : m
        )
      );
      setPendingRetry({
        conversationId: params.conversationId,
        content: params.content,
        clientMessageId: params.clientMessageId,
        roadmapId: params.roadmapId,
      });
      setErrorMessage(extractApiError(err));
    } finally {
      setIsSending(false);
    }
  };

  const handleSend = async (overrideContent?: string) => {
    const content = (overrideContent ?? inputValue).trim();
    if (!content || isSending) return;

    if (!overrideContent) {
      setInputValue('');
    }

    let targetConversationId = activeId;
    if (!targetConversationId) {
      try {
        const created = await createConversation({ roadmapId: selectedRoadmapId });
        skipNextLoadIdRef.current = created.id;
        setConversations((prev) => [created, ...prev]);
        setActiveId(created.id);
        targetConversationId = created.id;
      } catch (err) {
        setErrorMessage(extractApiError(err));
        return;
      }
    }

    const clientMessageId = generateClientMessageId();
    await executeSend({
      conversationId: targetConversationId,
      content,
      clientMessageId,
      roadmapId: selectedRoadmapId,
    });
  };

  const handleRetry = async () => {
    if (!pendingRetry || isSending) return;
    await executeSend({
      ...pendingRetry,
      isRetry: true,
    });
  };

  const activeConversation = conversations.find((c) => c.id === activeId) ?? null;

  return (
    <div className="flex h-[calc(100vh-4rem)] md:h-screen overflow-hidden bg-[var(--bg-main)]">
      {/* Desktop Conversation Sidebar */}
      <aside className="hidden md:block w-72 shrink-0 h-full">
        <ConversationSidebar
          conversations={conversations}
          activeConversationId={activeId}
          isLoading={isLoadingList}
          onSelect={(id) => setActiveId(id)}
          onCreateNew={handleCreateNew}
          onRename={handleRename}
          onDelete={handleDelete}
        />
      </aside>

      {/* Mobile Conversation Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-72 max-w-[85vw] h-full shadow-xl">
            <ConversationSidebar
              conversations={conversations}
              activeConversationId={activeId}
              isLoading={isLoadingList}
              onSelect={(id) => setActiveId(id)}
              onCreateNew={handleCreateNew}
              onRename={handleRename}
              onDelete={handleDelete}
              onCloseMobile={() => setMobileSidebarOpen(false)}
            />
          </div>
          <div
            className="flex-1 bg-black/40"
            onClick={() => setMobileSidebarOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        <header className="px-4 py-3 border-b border-[var(--border-color)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden p-2 rounded-md border border-[var(--border-color)] text-[var(--text-main)] hover:bg-black/5 dark:hover:bg-white/5"
              aria-label="Open conversations"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <Bot className="w-5 h-5 text-[var(--primary)] shrink-0" />
            <h1 className="text-base font-semibold text-[var(--text-main)] truncate">
              {activeConversation?.title || 'AI Learning Assistant'}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <MapIcon className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <select
              aria-label="Roadmap context"
              value={selectedRoadmapId ?? ''}
              onChange={(e) => handleRoadmapChange(e.target.value)}
              className="h-9 max-w-[220px] rounded-md border border-[var(--border-color)] bg-[var(--bg-main)] px-2.5 text-xs text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            >
              <option value="">General study (no roadmap)</option>
              {roadmaps.map((rm) => (
                <option key={rm.id} value={rm.id}>
                  {rm.title}
                </option>
              ))}
            </select>
          </div>
        </header>

        <ChatThread
          messages={messages}
          isLoadingMessages={isLoadingMessages}
          isSending={isSending}
          errorMessage={errorMessage}
          canRetry={Boolean(pendingRetry)}
          onRetry={handleRetry}
          onSelectStarterPrompt={(prompt) => handleSend(prompt)}
        />

        <MessageInput
          value={inputValue}
          onChange={setInputValue}
          onSend={() => handleSend()}
          disabled={isLoadingMessages}
          isSending={isSending}
        />
      </div>
    </div>
  );
};

export default AIAssistantPage;
