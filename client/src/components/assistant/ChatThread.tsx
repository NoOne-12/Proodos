import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  Copy,
  RefreshCw,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import { format } from 'date-fns';
import { AssistantMessage } from '../../types';
import { Button, cn } from '../ui/Button';

interface ChatThreadProps {
  messages: AssistantMessage[];
  isLoadingMessages: boolean;
  isSending: boolean;
  errorMessage: string | null;
  canRetry: boolean;
  onRetry: () => void;
  onSelectStarterPrompt: (prompt: string) => void;
}

const STARTER_PROMPTS = [
  'Break down a complex topic into a 45-minute study session.',
  'How should I structure my weekly learning consistency?',
  'Help me review key concepts and test my understanding.',
];

export const ChatThread: React.FC<ChatThreadProps> = ({
  messages,
  isLoadingMessages,
  isSending,
  errorMessage,
  canRetry,
  onRetry,
  onSelectStarterPrompt,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isSending, errorMessage]);

  const handleCopy = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  if (isLoadingMessages) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-sm text-[var(--text-muted)]">
        Loading conversation history...
      </div>
    );
  }

  if (messages.length === 0 && !isSending && !errorMessage) {
    return (
      <div className="flex-1 overflow-y-auto flex flex-col items-center justify-center p-6 text-center">
        <div className="w-12 h-12 rounded-2xl bg-[var(--primary)]/15 text-[var(--primary)] flex items-center justify-center mb-4">
          <Sparkles className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-semibold text-[var(--text-main)] mb-2">
          Proodos AI Learning Assistant
        </h2>
        <p className="text-sm text-[var(--text-muted)] max-w-md mb-6">
          Ask questions about your learning topics, plan focused study sessions, or select a roadmap above for tailored guidance.
        </p>
        <div className="grid gap-2.5 w-full max-w-lg">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onSelectStarterPrompt(prompt)}
              className="text-left text-sm px-4 py-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] hover:border-[var(--primary)] transition-colors text-[var(--text-main)]"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="max-w-3xl mx-auto space-y-4">
        {messages.map((msg) => {
          const isUser = msg.role === 'USER';
          const isFailed = msg.status === 'FAILED';
          const isCopied = copiedId === msg.id;

          return (
            <div
              key={msg.id}
              className={cn(
                'flex items-start gap-3',
                isUser ? 'flex-row-reverse' : 'flex-row'
              )}
            >
              <div
                className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5',
                  isUser
                    ? 'bg-[var(--primary)] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--primary)]'
                )}
              >
                {isUser ? <UserIcon className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
              </div>

              <div
                className={cn(
                  'group max-w-[85%] md:max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
                  isUser
                    ? 'bg-[var(--primary)] text-white rounded-tr-sm'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-main)] rounded-tl-sm',
                  isFailed && 'ring-2 ring-[var(--color-brand-brick)]'
                )}
              >
                <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                <div
                  className={cn(
                    'flex items-center justify-between gap-3 mt-2 text-[11px]',
                    isUser ? 'text-white/75' : 'text-[var(--text-muted)]'
                  )}
                >
                  <span>
                    {format(new Date(msg.createdAt), 'MMM d, HH:mm')}
                    {isFailed ? ' · Failed to get reply' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(msg.id, msg.content)}
                    aria-label="Copy message"
                    className={cn(
                      'inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors',
                      isUser
                        ? 'hover:bg-white/15 text-white/80 hover:text-white'
                        : 'hover:bg-black/5 dark:hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-main)]'
                    )}
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}

        {isSending && (
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--primary)] flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="rounded-2xl rounded-tl-sm px-4 py-3 bg-[var(--bg-surface)] border border-[var(--border-color)] text-sm text-[var(--text-muted)] animate-pulse">
              Thinking...
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--color-brand-brick)]/40 bg-[var(--color-brand-brick)]/10 px-4 py-3 text-sm text-[var(--text-main)]"
          >
            <div className="flex items-center gap-2 text-[var(--color-brand-brick)]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            {canRetry && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRetry}
                disabled={isSending}
                className="gap-1.5 shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </Button>
            )}
          </div>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  );
};
