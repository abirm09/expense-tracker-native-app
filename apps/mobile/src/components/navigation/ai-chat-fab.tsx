import { router } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';

/** Height of the bottom tab bar in app/(tabs)/_layout.tsx. Keep in sync. */
export const TAB_BAR_HEIGHT = Platform.OS === 'ios' ? 88 : 64;

/**
 * Floating "Ask AI" button shown above the tab bar on every main screen.
 * Opens the AI chat, where expenses and income can be added by typing.
 */
export function AiChatFab() {
  return (
    <View
      pointerEvents="box-none"
      className="absolute right-4"
      style={{ bottom: TAB_BAR_HEIGHT + 14 }}>
      <Pressable
        onPress={() => router.push('/ai-chat')}
        accessibilityRole="button"
        accessibilityLabel="Ask AI"
        accessibilityHint="Opens the AI chat to add expenses and income by typing"
        hitSlop={6}
        className="flex-row items-center gap-2 h-12 pl-3.5 pr-4 rounded-full active:opacity-90"
        style={{
          backgroundColor: '#059669',
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.22,
          shadowRadius: 8,
          elevation: 6,
        }}>
        <Icon as={Sparkles} size={18} color="#ffffff" />
        <Text className="text-sm font-bold text-white">Ask AI</Text>
      </Pressable>
    </View>
  );
}
