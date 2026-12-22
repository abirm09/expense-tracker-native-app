import * as React from 'react';
import { View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { AssistantAvatar } from '@/components/ai-chat/message-bubble';

function Dot({ delay }: { delay: number }) {
  const opacity = useSharedValue(0.3);

  React.useEffect(() => {
    opacity.value = withDelay(
      delay,
      withRepeat(withSequence(withTiming(1, { duration: 350 }), withTiming(0.3, { duration: 350 })), -1)
    );
  }, [delay, opacity]);

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={style} className="h-2 w-2 rounded-full bg-muted-foreground" />;
}

/** Three pulsing dots while the assistant is "thinking". */
export function TypingIndicator() {
  return (
    <View
      className="flex-row items-center gap-2 mb-3"
      accessibilityRole="progressbar"
      accessibilityLabel="Assistant is typing">
      <AssistantAvatar />
      <View className="flex-row items-center gap-1.5 rounded-2xl rounded-tl-md px-4 py-3.5 bg-muted border border-border/60">
        <Dot delay={0} />
        <Dot delay={150} />
        <Dot delay={300} />
      </View>
    </View>
  );
}
