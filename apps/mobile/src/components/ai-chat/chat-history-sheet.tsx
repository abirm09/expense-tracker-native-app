import { MessageSquare, SquarePen, Trash2, X } from 'lucide-react-native';
import * as React from 'react';
import { FlatList, Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { confirmAction } from '@/lib/dialogs';
import type { Conversation } from '@/store/slices/ai-assistant-slice';

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

interface ChatHistorySheetProps {
  visible: boolean;
  conversations: Conversation[];
  activeId: string | null;
  onClose: () => void;
  onOpen: (id: string) => void;
  onNewChat: () => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

export function ChatHistorySheet({
  visible,
  conversations,
  activeId,
  onClose,
  onOpen,
  onNewChat,
  onDelete,
  onClearAll,
}: ChatHistorySheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View className="flex-1 justify-end">
        <Pressable className="absolute inset-0 bg-black/50" onPress={onClose} accessibilityLabel="Close chat history" />
        <View
          className="bg-card rounded-t-3xl border-t border-border w-full max-w-xl self-center"
          style={{ maxHeight: Math.round(height * 0.75), paddingBottom: Math.max(insets.bottom, 16) }}>
          <View className="flex-row items-center justify-between px-5 pt-5 pb-3">
            <View>
              <Text variant="h4" className="font-bold">
                Chats
              </Text>
              <Text variant="muted" className="text-xs">
                Kept on this device until you sign out
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close"
              className="h-8 w-8 items-center justify-center rounded-full bg-muted">
              <Icon as={X} size={16} className="text-muted-foreground" />
            </Pressable>
          </View>

          <View className="px-5 pb-3">
            <Button onPress={onNewChat} className="flex-row items-center gap-2" style={{ backgroundColor: '#059669' }}>
              <Icon as={SquarePen} size={15} color="#ffffff" />
              <Text className="text-white font-semibold text-sm">New chat</Text>
            </Button>
          </View>

          <FlatList
            data={conversations}
            keyExtractor={(item) => item.id}
            contentContainerClassName="px-3 pb-2"
            ListEmptyComponent={
              <View className="items-center py-10 gap-2">
                <Icon as={MessageSquare} size={22} className="text-muted-foreground" />
                <Text variant="muted" className="text-xs">
                  No chats yet
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const active = item.id === activeId;
              return (
                <Pressable
                  onPress={() => onOpen(item.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={`flex-row items-center gap-3 px-3 py-3 rounded-xl ${
                    active ? 'bg-emerald-500/10' : 'active:bg-muted'
                  }`}>
                  <Icon as={MessageSquare} size={16} className="text-muted-foreground" />
                  <View className="flex-1">
                    <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text variant="muted" className="text-[11px]">
                      {formatWhen(item.updatedAt)} · {item.messages.length} messages
                    </Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      confirmAction({
                        title: 'Delete chat?',
                        message: `"${item.title}" will be removed from this device.`,
                        confirmText: 'Delete',
                        destructive: true,
                        onConfirm: () => onDelete(item.id),
                      })
                    }
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete chat ${item.title}`}
                    className="h-8 w-8 items-center justify-center rounded-full active:bg-muted">
                    <Icon as={Trash2} size={15} className="text-muted-foreground" />
                  </Pressable>
                </Pressable>
              );
            }}
          />

          {conversations.length > 1 && (
            <Pressable
              onPress={() =>
                confirmAction({
                  title: 'Delete all chats?',
                  message: 'Every chat on this device will be removed.',
                  confirmText: 'Delete all',
                  destructive: true,
                  onConfirm: onClearAll,
                })
              }
              className="self-center mt-1 px-3 py-2">
              <Text className="text-xs font-semibold text-destructive">Delete all chats</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}
