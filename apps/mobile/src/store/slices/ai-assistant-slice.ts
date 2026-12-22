import { createSlice, PayloadAction } from '@reduxjs/toolkit';

import type { AiAction } from '@/types/ai';

/**
 * Chats with the AI assistant. They live in memory on this device and are
 * cleared on sign-out. Entries the assistant proposes are also kept in the
 * database (public.ai_actions), so unsaved ones stay available for approval on
 * the AI Tools & MCP screen.
 */

export type ChatRole = 'user' | 'assistant';

/** In-app shortcut shown under an assistant message. */
export interface ChatLink {
  label: string;
  href: '/ai-settings';
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  createdAt: string;
  /** Entries the assistant proposed with this message. */
  actions?: AiAction[];
  links?: ChatLink[];
  /** An error notice. Shown in the chat but never sent to the model. */
  failed?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

interface AiAssistantState {
  conversations: Conversation[];
  activeConversationId: string | null;
  /** Conversation currently waiting for an assistant reply. */
  replyingConversationId: string | null;
}

const initialState: AiAssistantState = {
  conversations: [],
  activeConversationId: null,
  replyingConversationId: null,
};

const MAX_CONVERSATIONS = 30;
const MAX_MESSAGES_PER_CONVERSATION = 200;

export const createId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 42 ? `${clean.slice(0, 40)}…` : clean || 'New chat';
}

export const aiAssistantSlice = createSlice({
  name: 'aiAssistant',
  initialState,
  reducers: {
    /** Opens an empty chat; the conversation is created with its first message. */
    startNewChat: (state) => {
      state.activeConversationId = null;
    },
    openConversation: (state, action: PayloadAction<string>) => {
      if (state.conversations.some((c) => c.id === action.payload)) {
        state.activeConversationId = action.payload;
      }
    },
    /** Adds a user message, creating the conversation when needed. */
    sendUserMessage: (
      state,
      action: PayloadAction<{ conversationId: string; message: ChatMessage }>
    ) => {
      const { conversationId, message } = action.payload;
      let conversation = state.conversations.find((c) => c.id === conversationId);
      if (!conversation) {
        conversation = {
          id: conversationId,
          title: titleFrom(message.text),
          createdAt: message.createdAt,
          updatedAt: message.createdAt,
          messages: [],
        };
        state.conversations.unshift(conversation);
        state.conversations = state.conversations.slice(0, MAX_CONVERSATIONS);
      }
      conversation.messages.push(message);
      conversation.messages = conversation.messages.slice(-MAX_MESSAGES_PER_CONVERSATION);
      conversation.updatedAt = message.createdAt;
      state.activeConversationId = conversationId;
      state.replyingConversationId = conversationId;
    },
    receiveAssistantMessage: (
      state,
      action: PayloadAction<{ conversationId: string; message: ChatMessage }>
    ) => {
      const { conversationId, message } = action.payload;
      const conversation = state.conversations.find((c) => c.id === conversationId);
      if (conversation) {
        conversation.messages.push(message);
        conversation.messages = conversation.messages.slice(-MAX_MESSAGES_PER_CONVERSATION);
        conversation.updatedAt = message.createdAt;
      }
      if (state.replyingConversationId === conversationId) {
        state.replyingConversationId = null;
      }
    },
    /** Refreshes an entry's status wherever it is shown. */
    updateChatAction: (state, action: PayloadAction<AiAction>) => {
      for (const conversation of state.conversations) {
        for (const message of conversation.messages) {
          message.actions = message.actions?.map((item) =>
            item.id === action.payload.id ? action.payload : item
          );
        }
      }
    },
    deleteConversation: (state, action: PayloadAction<string>) => {
      state.conversations = state.conversations.filter((c) => c.id !== action.payload);
      if (state.activeConversationId === action.payload) state.activeConversationId = null;
      if (state.replyingConversationId === action.payload) state.replyingConversationId = null;
    },
    clearConversations: (state) => {
      state.conversations = [];
      state.activeConversationId = null;
      state.replyingConversationId = null;
    },
    /** Sign-out: chats can contain financial details, so nothing is kept. */
    resetAiAssistant: () => initialState,
  },
});

export const {
  startNewChat,
  openConversation,
  sendUserMessage,
  receiveAssistantMessage,
  updateChatAction,
  deleteConversation,
  clearConversations,
  resetAiAssistant,
} = aiAssistantSlice.actions;

export default aiAssistantSlice.reducer;
