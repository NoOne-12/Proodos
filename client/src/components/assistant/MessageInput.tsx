import React, { useRef, useEffect } from 'react';
import { Send } from 'lucide-react';
import { Button } from '../ui/Button';

const MAX_MESSAGE_LENGTH = 4000;

interface MessageInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  disabled?: boolean;
  isSending?: boolean;
}

export const MessageInput: React.FC<MessageInputProps> = ({
  value,
  onChange,
  onSend,
  disabled = false,
  isSending = false,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  const trimmedLength = value.trim().length;
  const isOverLimit = value.length > MAX_MESSAGE_LENGTH;
  const canSubmit = !disabled && !isSending && trimmedLength > 0 && !isOverLimit;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSubmit) {
        onSend();
      }
    }
  };

  return (
    <div className="border-t border-[var(--border-color)] bg-[var(--bg-surface)] p-3 md:p-4">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-end gap-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2 focus-within:ring-2 focus-within:ring-[var(--primary)]">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || isSending}
            placeholder="Ask about a topic, your roadmap, or study strategy..."
            aria-label="Message input"
            className="flex-1 resize-none bg-transparent text-sm text-[var(--text-main)] placeholder:text-[var(--text-muted)] focus:outline-none py-1.5 max-h-40 disabled:opacity-60"
          />
          <Button
            type="button"
            size="sm"
            onClick={onSend}
            disabled={!canSubmit}
            aria-label="Send message"
            className="shrink-0 h-9 px-3 gap-1.5"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">{isSending ? 'Sending...' : 'Send'}</span>
          </Button>
        </div>
        <div className="flex items-center justify-between mt-1.5 px-1 text-[11px] text-[var(--text-muted)]">
          <span>Press Enter to send, Shift+Enter for a new line</span>
          {value.length > MAX_MESSAGE_LENGTH - 500 && (
            <span className={isOverLimit ? 'text-[var(--color-brand-brick)] font-medium' : ''}>
              {value.length} / {MAX_MESSAGE_LENGTH}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
