import { Href, router } from 'expo-router';
import { ChevronRight, Sparkles } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, View } from 'react-native';

import { TransactionDraftCard } from '@/components/ai-chat/transaction-draft-card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { ChatMessage } from '@/store/slices/ai-assistant-slice';

const AI_GREEN = '#059669';

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function AssistantAvatar({ size = 28 }: { size?: number }) {
  return (
    <View
      className="rounded-full items-center justify-center"
      style={{ width: size, height: size, backgroundColor: `${AI_GREEN}1f` }}>
      <Icon as={Sparkles} size={Math.round(size * 0.5)} color={AI_GREEN} />
    </View>
  );
}

interface MessageBubbleProps {
  message: ChatMessage;
  onDiscardDraft: (messageId: string) => void;
}

export const MessageBubble = React.memo(function MessageBubble({ message, onDiscardDraft }: MessageBubbleProps) {
  const isUser = message.role === 'user';
  const time = formatTime(message.createdAt);

  if (isUser) {
    return (
      <View className="items-end mb-3 pl-12">
        <View className="rounded-2xl rounded-br-md px-3.5 py-2.5" style={{ backgroundColor: AI_GREEN }}>
          <Text className="text-sm text-white" selectable>
            {message.text}
          </Text>
        </View>
        {time ? <Text className="text-[10px] text-muted-foreground mt-1 mr-1">{time}</Text> : null}
      </View>
    );
  }

  return (
    <View className="flex-row items-start gap-2 mb-3 pr-6">
      <AssistantAvatar />
      <View className="flex-1">
        <View className="self-start max-w-full rounded-2xl rounded-tl-md px-3.5 py-2.5 bg-muted border border-border/60">
          <Text className="text-sm text-foreground" selectable>
            {message.text}
          </Text>
        </View>

        {message.draft && (
          <TransactionDraftCard draft={message.draft} onDiscard={() => onDiscardDraft(message.id)} />
        )}

        {message.links?.map((link) => (
          <Pressable
            key={link.href}
            onPress={() => router.navigate(link.href as Href)}
            accessibilityRole="link"
            className="self-start mt-2 flex-row items-center gap-1 px-3 py-1.5 rounded-full border border-border bg-card active:bg-muted">
            <Text className="text-xs font-semibold" style={{ color: AI_GREEN }}>
              {link.label}
            </Text>
            <Icon as={ChevronRight} size={13} color={AI_GREEN} />
          </Pressable>
        ))}

        {time ? <Text className="text-[10px] text-muted-foreground mt-1 ml-1">{time}</Text> : null}
      </View>
    </View>
  );
});
