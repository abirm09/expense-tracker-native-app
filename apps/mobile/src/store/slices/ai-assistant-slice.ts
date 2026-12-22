import { createSlice, PayloadAction } from '@reduxjs/toolkit';

/**
 * AI assistant UI state: chat conversations and the MCP tool preferences.
 *
 * Preview phase: everything lives in memory on this device and is cleared on
 * sign-out. Nothing is sent to a server yet; the backend will replace the
 * local preview replies (see lib/ai-chat-preview.ts).
 */

export type ChatRole = 'user' | 'assistant';

export type DraftStatus = 'pending' | 'saved' | 'discarded';

/** A transaction the assistant proposes. The user always confirms before it is saved. */
export interface TransactionDraft {
  kind: 'expense' | 'income';
  amount: number;
  title: string;
  categoryName: string | null;
  accountName: string | null;
  date: string;
  status: DraftStatus;
}

/** In-app shortcut shown under an assistant message. */
export interface ChatLink {
  label: string;
  href: '/reports' | '/debts' | '/accounts' | '/expenses' | '/income' | '/mcp-tools';
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  createdAt: string;
  draft?: TransactionDraft;
  links?: ChatLink[];
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export const MCP_TOOL_IDS = [
  'list_accounts',
  'list_categories',
  'get_summary',
  'search_transactions',
  'add_expense',
  'add_income',
  'transfer_money',
  'record_lend_borrow',
] as const;
export type McpToolId = (typeof MCP_TOOL_IDS)[number];

export type AiDailyLimit = 'none' | 5000 | 20000 | 50000;

export interface McpPreferences {
  tools: Record<McpToolId, boolean>;
  /** The AI must show a summary and wait for "Save" before writing anything. */
  requireConfirmation: boolean;
  /** Most money the AI may record per day without opening the app. */
  dailyLimit: AiDailyLimit;
}

interface AiAssistantState {
  conversations: Conversation[];
  activeConversationId: string | null;
  /** Conversation currently waiting for an assistant reply. */
  replyingConversationId: string | null;
  mcp: McpPreferences;
}

const defaultMcp: McpPreferences = {
  tools: {
    list_accounts: true,
    list_categories: true,
    get_summary: true,
    search_transactions: true,
    add_expense: true,
    add_income: true,
    transfer_money: false,
    record_lend_borrow: false,
  },
  requireConfirmation: true,
  dailyLimit: 20000,
};

const initialState: AiAssistantState = {
  conversations: [],
  activeConversationId: null,
  replyingConversationId: null,
  mcp: defaultMcp,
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
    setDraftStatus: (
      state,
      action: PayloadAction<{ conversationId: string; messageId: string; status: DraftStatus }>
    ) => {
      const { conversationId, messageId, status } = action.payload;
      const message = state.conversations
        .find((c) => c.id === conversationId)
        ?.messages.find((m) => m.id === messageId);
      if (message?.draft) {
        message.draft.status = status;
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
    setMcpTool: (state, action: PayloadAction<{ id: McpToolId; enabled: boolean }>) => {
      state.mcp.tools[action.payload.id] = action.payload.enabled;
    },
    setMcpRequireConfirmation: (state, action: PayloadAction<boolean>) => {
      state.mcp.requireConfirmation = action.payload;
    },
    setMcpDailyLimit: (state, action: PayloadAction<AiDailyLimit>) => {
      state.mcp.dailyLimit = action.payload;
    },
    resetMcpPreferences: (state) => {
      state.mcp = defaultMcp;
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
  setDraftStatus,
  deleteConversation,
  clearConversations,
  setMcpTool,
  setMcpRequireConfirmation,
  setMcpDailyLimit,
  resetMcpPreferences,
  resetAiAssistant,
} = aiAssistantSlice.actions;

export default aiAssistantSlice.reducer;
