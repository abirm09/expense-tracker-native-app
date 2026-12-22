import { router } from 'expo-router';
import { ArrowLeft, ChevronRight, History, KeyRound, SquarePen, Wrench } from 'lucide-react-native';
import * as React from 'react';
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatComposer } from '@/components/ai-chat/chat-composer';
import { ChatEmptyState } from '@/components/ai-chat/chat-empty-state';
import { ChatHistorySheet } from '@/components/ai-chat/chat-history-sheet';
import { AssistantAvatar, MessageBubble } from '@/components/ai-chat/message-bubble';
import { TypingIndicator } from '@/components/ai-chat/typing-indicator';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/context/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { formatBDT } from '@/lib/format-currency';
import { useAppDispatch, useAppSelector } from '@/store';
import { useSendAiChatMutation } from '@/store/api/ai-assistant-api';
import { useGetAiUserSettingsQuery } from '@/store/api/ai-settings-api';
import {
  ChatMessage,
  clearConversations,
  createId,
  deleteConversation,
  openConversation,
  receiveAssistantMessage,
  sendUserMessage,
  startNewChat,
  updateChatAction,
} from '@/store/slices/ai-assistant-slice';
import type { AiChatRequest } from '@/types/ai';

const EMPTY: ChatMessage[] = [];
/** The server reads at most this many; older messages would only cost tokens. */
const MAX_SENT_MESSAGES = 20;

/** What the assistant needs to know: recent messages and what became of its drafts. */
function buildRequest(history: ChatMessage[], text: string): AiChatRequest {
  return {
    messages: [
      ...history
        .filter((message) => !message.failed)
        .slice(1 - MAX_SENT_MESSAGES)
        .map(({ role, text: said }) => ({ role, text: said })),
      { role: 'user', text },
    ],
    drafts: history
      .flatMap((message) => message.actions ?? [])
      .slice(-MAX_SENT_MESSAGES)
      .map((action) => ({
        id: action.id,
        status: action.status,
        summary: `${action.kind} ${formatBDT(action.amount)} "${action.title}" on ${action.date}, ${action.account_name ?? 'no account'}, ${action.category_name ?? 'no category'}`,
      })),
  };
}

function HeaderButton({
  icon,
  label,
  onPress,
}: {
  icon: typeof History;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="h-9 w-9 items-center justify-center rounded-full active:bg-muted">
      <Icon as={icon} size={18} className="text-foreground" />
    </Pressable>
  );
}

/** Keeps the composer clear of the home indicator, but not while the keyboard is up. */
function useKeyboardVisible() {
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () =>
      setVisible(true)
    );
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setVisible(false)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

export default function AiChatScreen() {
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardVisible();
  const { profile, user } = useAuth();

  const conversations = useAppSelector((state) => state.aiAssistant.conversations);
  const activeId = useAppSelector((state) => state.aiAssistant.activeConversationId);
  const replyingId = useAppSelector((state) => state.aiAssistant.replyingConversationId);
  const [showHistory, setShowHistory] = React.useState(false);

  const active = conversations.find((c) => c.id === activeId) ?? null;
  const messages = active?.messages ?? EMPTY;
  const isReplying = Boolean(active && replyingId === active.id);

  const { data: aiSettings } = useGetAiUserSettingsQuery();
  const [sendChat] = useSendAiChatMutation();

  const firstName =
    (profile?.full_name || user?.email?.split('@')[0] || 'there').trim().split(/\s+/)[0] || 'there';

  const handleSend = React.useCallback(
    async (text: string) => {
      const conversationId = activeId ?? createId();
      dispatch(
        sendUserMessage({
          conversationId,
          message: { id: createId(), role: 'user', text, createdAt: new Date().toISOString() },
        })
      );

      // The store is global, so the reply still lands if the user leaves this screen.
      const reply = (message: Pick<ChatMessage, 'text' | 'actions' | 'links' | 'failed'>) =>
        dispatch(
          receiveAssistantMessage({
            conversationId,
            message: { id: createId(), role: 'assistant', createdAt: new Date().toISOString(), ...message },
          })
        );

      const { data, error } = await sendChat(buildRequest(messages, text));
      if (data) {
        // Drafts shown earlier (e.g. replaced ones) change in place; the rest are new.
        const known = new Set(messages.flatMap((m) => m.actions ?? []).map((a) => a.id));
        data.actions.filter((a) => known.has(a.id)).forEach((a) => dispatch(updateChatAction(a)));
        reply({
          text: data.text,
          actions: data.actions.filter((a) => !known.has(a.id) && a.status !== 'discarded'),
        });
        return;
      }
      const code = (error as { code?: string } | undefined)?.code;
      reply({
        text: getErrorMessage(error, 'Could not reach the assistant. Please try again.'),
        failed: true,
        links:
          code === 'no_key' || code === 'shared_limit' || code === 'ai_unavailable'
            ? [{ label: 'Open AI Settings', href: '/ai-settings' }]
            : undefined,
      });
    },
    [activeId, dispatch, messages, sendChat]
  );

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // Newest message at the bottom: an inverted list keeps the view pinned to
  // the latest message as replies arrive and the keyboard opens.
  const listData = React.useMemo(() => [...messages].reverse(), [messages]);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'left', 'right']}>
      {/* Header */}
      <View className="flex-row items-center gap-2 px-3 py-2 border-b border-border">
        <HeaderButton icon={ArrowLeft} label="Back" onPress={goBack} />
        <AssistantAvatar size={34} />
        <View className="flex-1 ml-1">
          <Text className="font-bold text-base" numberOfLines={1}>
            AI Assistant
          </Text>
          <View className="flex-row items-center gap-1.5">
            <View className={`h-1.5 w-1.5 rounded-full ${aiSettings?.active ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            <Text variant="muted" className="text-[11px]" numberOfLines={1}>
              {aiSettings?.active
                ? `${aiSettings.active.display_name} · ${aiSettings.active.key_source === 'own' ? 'your key' : 'shared key'}`
                : aiSettings
                  ? 'Needs an API key'
                  : 'Reads and records your entries'}
            </Text>
          </View>
        </View>
        <HeaderButton icon={History} label="Chat history" onPress={() => setShowHistory(true)} />
        <HeaderButton icon={SquarePen} label="New chat" onPress={() => dispatch(startNewChat())} />
        <HeaderButton icon={Wrench} label="AI tools and MCP setup" onPress={() => router.push('/mcp-tools')} />
      </View>

      {aiSettings && !aiSettings.active && (
        <Pressable
          onPress={() => router.navigate('/ai-settings')}
          accessibilityRole="button"
          className="flex-row items-center gap-2 px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/20">
          <Icon as={KeyRound} size={13} className="text-amber-700 dark:text-amber-400" />
          <Text className="text-xs text-amber-800 dark:text-amber-300 flex-1">
            Add your Anthropic, OpenAI or Gemini API key to use the assistant.
          </Text>
          <Icon as={ChevronRight} size={14} className="text-amber-700 dark:text-amber-400" />
        </Pressable>
      )}

      <KeyboardAvoidingView
        // Expo is edge-to-edge on Android, so the window does not resize for
        // the keyboard; padding is needed on both platforms.
        behavior="padding"
        style={{ flex: 1 }}>
        {messages.length === 0 ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16 }}>
            <ChatEmptyState name={firstName} onPick={handleSend} />
          </ScrollView>
        ) : (
          <FlatList
            inverted
            data={listData}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => <MessageBubble message={item} />}
            // In an inverted list the header renders at the bottom, under the newest message.
            ListHeaderComponent={isReplying ? <TypingIndicator /> : undefined}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12 }}
            className="flex-1"
          />
        )}

        <ChatComposer onSend={handleSend} disabled={replyingId !== null} bottomInset={keyboardVisible ? 0 : insets.bottom} />
      </KeyboardAvoidingView>

      <ChatHistorySheet
        visible={showHistory}
        conversations={conversations}
        activeId={activeId}
        onClose={() => setShowHistory(false)}
        onOpen={(id) => {
          dispatch(openConversation(id));
          setShowHistory(false);
        }}
        onNewChat={() => {
          dispatch(startNewChat());
          setShowHistory(false);
        }}
        onDelete={(id) => dispatch(deleteConversation(id))}
        onClearAll={() => {
          dispatch(clearConversations());
          setShowHistory(false);
        }}
      />
    </SafeAreaView>
  );
}
