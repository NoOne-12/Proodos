import React, { useState } from 'react';
import {
  Check,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { ConversationSummary } from '../../types';
import { Button, cn } from '../ui/Button';

interface ConversationSidebarProps {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  isLoading: boolean;
  onSelect: (id: string) => void;
  onCreateNew: () => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onCloseMobile?: () => void;
}

export const ConversationSidebar: React.FC<ConversationSidebarProps> = ({
  conversations,
  activeConversationId,
  isLoading,
  onSelect,
  onCreateNew,
  onRename,
  onDelete,
  onCloseMobile,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const startEditing = (conv: ConversationSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteId(null);
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const cancelEditing = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditingId(null);
    setEditingTitle('');
  };

  const saveRename = async (id: string, e?: React.FormEvent | React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    const trimmed = editingTitle.trim();
    if (!trimmed) return;
    setBusyId(id);
    try {
      await onRename(id, trimmed);
      setEditingId(null);
      setEditingTitle('');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-color)]">
      <div className="p-4 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
        <Button
          onClick={() => {
            onCreateNew();
            onCloseMobile?.();
          }}
          size="sm"
          className="w-full gap-2"
        >
          <Plus className="w-4 h-4" />
          New Conversation
        </Button>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="md:hidden p-2 rounded-md text-[var(--text-muted)] hover:bg-black/5 dark:hover:bg-white/5"
            aria-label="Close conversations sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {isLoading && conversations.length === 0 ? (
          <div className="p-4 text-sm text-[var(--text-muted)] text-center">
            Loading conversations...
          </div>
        ) : conversations.length === 0 ? (
          <div className="p-4 text-sm text-[var(--text-muted)] text-center">
            No conversations yet. Start a new chat to begin.
          </div>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isEditing = editingId === conv.id;
            const isDeleting = confirmDeleteId === conv.id;
            const isBusy = busyId === conv.id;

            return (
              <div
                key={conv.id}
                onClick={() => {
                  if (!isEditing) {
                    onSelect(conv.id);
                    onCloseMobile?.();
                  }
                }}
                className={cn(
                  'group rounded-lg px-3 py-2.5 cursor-pointer transition-colors border',
                  isActive
                    ? 'bg-[var(--primary)]/10 border-[var(--primary)]/30 text-[var(--text-main)]'
                    : 'border-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[var(--text-main)]'
                )}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => saveRename(conv.id, e)}
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      maxLength={120}
                      autoFocus
                      aria-label="Rename conversation"
                      className="flex-1 min-w-0 h-7 px-2 text-xs rounded border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-main)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                    />
                    <button
                      type="submit"
                      disabled={isBusy || !editingTitle.trim()}
                      className="p-1 text-[var(--primary)] hover:opacity-80 disabled:opacity-40"
                      aria-label="Save title"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={cancelEditing}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-main)]"
                      aria-label="Cancel rename"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : isDeleting ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-[var(--color-brand-brick)] font-medium truncate">
                      Delete chat?
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => handleDelete(conv.id, e)}
                        className="px-2 py-0.5 rounded bg-[var(--color-brand-brick)] text-white hover:opacity-90 disabled:opacity-50"
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(null);
                        }}
                        className="px-2 py-0.5 rounded border border-[var(--border-color)] text-[var(--text-muted)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <MessageSquare className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{conv.title}</p>
                        <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {formatDistanceToNow(new Date(conv.updatedAt), { addSuffix: true })}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        onClick={(e) => startEditing(conv, e)}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-black/5 dark:hover:bg-white/10"
                        aria-label={`Rename ${conv.title}`}
                        title="Rename"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingId(null);
                          setConfirmDeleteId(conv.id);
                        }}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--color-brand-brick)] hover:bg-black/5 dark:hover:bg-white/10"
                        aria-label={`Delete ${conv.title}`}
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
