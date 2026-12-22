import { router } from 'expo-router';
import { ArrowLeft, History, Info, SquarePen, Wrench } from 'lucide-react-native';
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
import { buildPreviewReply } from '@/lib/ai-chat-preview';
import { useAppDispatch, useAppSelector } from '@/store';
import { useGetAccountsQuery } from '@/store/api/accounts-api';
import { useGetCategoriesQuery } from '@/store/api/categories-api';
import {
  ChatMessage,
  clearConversations,
  createId,
  deleteConversation,
  openConversation,
  receiveAssistantMessage,
  sendUserMessage,
  setDraftStatus,
  startNewChat,
} from '@/store/slices/ai-assistant-slice';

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
  const messages = React.useMemo(() => active?.messages ?? [], [active]);
  const isReplying = Boolean(active && replyingId === active.id);

  // Preview replies resolve category and account names from the user's own data.
  const { data: expenseCategories = [] } = useGetCategoriesQuery({ type: 'expense' });
  const { data: incomeCategories = [] } = useGetCategoriesQuery({ type: 'income' });
  const { data: accounts = [] } = useGetAccountsQuery();
  const contextRef = React.useRef({ expenseCategories, incomeCategories, accounts });
  React.useEffect(() => {
    contextRef.current = { expenseCategories, incomeCategories, accounts };
  }, [expenseCategories, incomeCategories, accounts]);

  const firstName =
    (profile?.full_name || user?.email?.split('@')[0] || 'there').trim().split(/\s+/)[0] || 'there';

  const handleSend = React.useCallback(
    (text: string) => {
      const conversationId = activeId ?? createId();
      const now = new Date().toISOString();
      dispatch(
        sendUserMessage({
          conversationId,
          message: { id: createId(), role: 'user', text, createdAt: now },
        })
      );

      // Preview only: a local reply after a short "typing" pause. The store is
      // global, so the reply still lands if the user leaves this screen.
      setTimeout(() => {
        const reply = buildPreviewReply(text, contextRef.current);
        const message: ChatMessage = {
          id: createId(),
          role: 'assistant',
          text: reply.text,
          createdAt: new Date().toISOString(),
          links: reply.links,
          draft: reply.draft ? { ...reply.draft, status: 'pending' } : undefined,
        };
        dispatch(receiveAssistantMessage({ conversationId, message }));
      }, 700 + Math.random() * 500);
    },
    [activeId, dispatch]
  );

  const handleDiscardDraft = React.useCallback(
    (messageId: string) => {
      if (activeId) dispatch(setDraftStatus({ conversationId: activeId, messageId, status: 'discarded' }));
    },
    [activeId, dispatch]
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
            <View className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            <Text variant="muted" className="text-[11px]" numberOfLines={1}>
              Preview · not connected yet
            </Text>
          </View>
        </View>
        <HeaderButton icon={History} label="Chat history" onPress={() => setShowHistory(true)} />
        <HeaderButton icon={SquarePen} label="New chat" onPress={() => dispatch(startNewChat())} />
        <HeaderButton icon={Wrench} label="AI tools and MCP setup" onPress={() => router.push('/mcp-tools')} />
      </View>

      {/* Preview notice */}
      <View className="flex-row items-center gap-2 px-4 py-2 bg-amber-500/10 border-b border-amber-500/20">
        <Icon as={Info} size={13} className="text-amber-700 dark:text-amber-400" />
        <Text className="text-[11px] text-amber-800 dark:text-amber-300 flex-1">
          Preview mode: replies are generated on this device and nothing is saved yet.
        </Text>
      </View>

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
            renderItem={({ item }) => <MessageBubble message={item} onDiscardDraft={handleDiscardDraft} />}
            // In an inverted list the header renders at the bottom, under the newest message.
            ListHeaderComponent={isReplying ? <TypingIndicator /> : undefined}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12 }}
            className="flex-1"
          />
        )}

        <ChatComposer onSend={handleSend} disabled={isReplying} bottomInset={keyboardVisible ? 0 : insets.bottom} />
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
