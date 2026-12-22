import { ArrowDownLeft, ArrowUpRight, BarChart3, ShoppingCart } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, View } from 'react-native';

import { AssistantAvatar } from '@/components/ai-chat/message-bubble';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';

const SUGGESTIONS = [
  { text: 'Spent 250 on lunch from bKash', icon: ArrowUpRight },
  { text: 'Got 50k salary in my bank account', icon: ArrowDownLeft },
  { text: 'Paid 1,200 for groceries yesterday', icon: ShoppingCart },
  { text: 'How much did I spend this month?', icon: BarChart3 },
];

interface ChatEmptyStateProps {
  name: string;
  onPick: (text: string) => void;
}

/** First screen of a new chat: a greeting and tap-to-send examples. */
export function ChatEmptyState({ name, onPick }: ChatEmptyStateProps) {
  return (
    <View className="flex-1 items-center justify-center px-2 py-8">
      <AssistantAvatar size={56} />
      <Text variant="h3" className="font-bold text-center mt-4">
        Hi {name}, what did you spend today?
      </Text>
      <Text variant="muted" className="text-sm text-center mt-1.5 max-w-xs">
        Type it like you&apos;d tell a friend. I&apos;ll prepare the entry and you confirm before it&apos;s saved.
      </Text>

      <View className="w-full max-w-md mt-6 gap-2">
        {SUGGESTIONS.map(({ text, icon }) => (
          <Pressable
            key={text}
            onPress={() => onPick(text)}
            accessibilityRole="button"
            accessibilityHint="Sends this example message"
            className="flex-row items-center gap-3 px-4 py-3 rounded-2xl border border-border bg-card active:bg-muted">
            <Icon as={icon} size={16} className="text-muted-foreground" />
            <Text className="text-sm text-foreground flex-1">{text}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
