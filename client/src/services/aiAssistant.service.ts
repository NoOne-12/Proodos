import api from './api';
import {
  ConversationDetail,
  ConversationSummary,
  SendMessageResponse,
} from '../types';

export async function listConversations(): Promise<ConversationSummary[]> {
  const res = await api.get<{ success: boolean; data: ConversationSummary[] }>(
    '/ai/conversations'
  );
  return res.data.data;
}

export async function createConversation(input?: {
  title?: string;
  roadmapId?: string | null;
}): Promise<ConversationSummary> {
  const res = await api.post<{ success: boolean; data: ConversationSummary }>(
    '/ai/conversations',
    input ?? {}
  );
  return res.data.data;
}

export async function getConversation(id: string): Promise<ConversationDetail> {
  const res = await api.get<{ success: boolean; data: ConversationDetail }>(
    `/ai/conversations/${id}`
  );
  return res.data.data;
}

export async function updateConversation(
  id: string,
  input: { title?: string; roadmapId?: string | null }
): Promise<ConversationSummary> {
  const res = await api.patch<{ success: boolean; data: ConversationSummary }>(
    `/ai/conversations/${id}`,
    input
  );
  return res.data.data;
}

export async function deleteConversation(id: string): Promise<void> {
  await api.delete(`/ai/conversations/${id}`);
}

export async function sendConversationMessage(
  conversationId: string,
  input: {
    content: string;
    clientMessageId: string;
    roadmapId?: string | null;
  }
): Promise<SendMessageResponse> {
  const res = await api.post<{ success: boolean; data: SendMessageResponse }>(
    `/ai/conversations/${conversationId}/messages`,
    input
  );
  return res.data.data;
}
