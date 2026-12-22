import { ArrowUp } from 'lucide-react-native';
import * as React from 'react';
import { Platform, Pressable, TextInput, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';

const MAX_LENGTH = 1000;

interface ChatComposerProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  bottomInset: number;
}

export function ChatComposer({ onSend, disabled, bottomInset }: ChatComposerProps) {
  const [text, setText] = React.useState('');
  const canSend = text.trim().length > 0 && !disabled;

  const handleSend = () => {
    if (!canSend) return;
    onSend(text.trim());
    setText('');
  };

  return (
    <View
      className="border-t border-border bg-background px-3 pt-2.5"
      style={{ paddingBottom: Math.max(bottomInset, 10) }}>
      <View className="flex-row items-end gap-2 rounded-3xl border border-input bg-card pl-4 pr-1.5 py-1.5">
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Tell me what you spent or earned…"
          multiline
          maxLength={MAX_LENGTH}
          accessibilityLabel="Message the AI assistant"
          // Enter sends on web; Shift+Enter adds a new line.
          onKeyPress={(event) => {
            const native = event.nativeEvent as { key: string; shiftKey?: boolean };
            if (Platform.OS === 'web' && native.key === 'Enter' && !native.shiftKey) {
              event.preventDefault();
              handleSend();
            }
          }}
          className={cn(
            'flex-1 text-base leading-5 text-foreground py-2 max-h-28 placeholder:text-muted-foreground',
            Platform.select({ web: 'outline-none' })
          )}
          textAlignVertical="center"
        />
        <Pressable
          onPress={handleSend}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Send message"
          accessibilityState={{ disabled: !canSend }}
          className="h-9 w-9 rounded-full items-center justify-center"
          style={{ backgroundColor: canSend ? '#059669' : '#94a3b866' }}>
          <Icon as={ArrowUp} size={18} color="#ffffff" />
        </Pressable>
      </View>
      <Text variant="muted" className="text-[10px] text-center mt-1.5">
        AI can make mistakes. You always confirm before anything is saved.
      </Text>
    </View>
  );
}
