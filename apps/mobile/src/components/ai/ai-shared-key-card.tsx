import * as React from 'react';
import { Pressable, Switch, View } from 'react-native';

import { Card, CardContent } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { confirmAction, showAlert } from '@/lib/dialogs';
import { getErrorMessage } from '@/lib/errors';
import { useSetAiSharedKeyMutation } from '@/store/api/ai-settings-api';
import type { AiUserSettings } from '@/types/ai';

const LIMITS = [10, 25, 50, 100];

/** Owner only: whether people without a key may use the owner's keys, and how much. */
export function AiSharedKeyCard({ shared }: { shared: AiUserSettings['shared_key'] }) {
  const [setSharedKey, { isLoading }] = useSetAiSharedKeyMutation();

  const save = async (changes: { enabled?: boolean; dailyRequests?: number }) => {
    try {
      await setSharedKey(changes).unwrap();
    } catch (err) {
      showAlert('Could not change sharing', getErrorMessage(err, 'Please try again.'));
    }
  };

  const handleToggle = (enabled: boolean) => {
    if (!enabled) {
      void save({ enabled });
      return;
    }
    confirmAction({
      title: 'Share your keys with every user?',
      message: 'Anyone with an account in this app can use the assistant without their own key, and you pay for it.',
      confirmText: 'Share',
      onConfirm: () => save({ enabled }),
    });
  };

  return (
    <Card className="border-border">
      <CardContent className="py-4 gap-3">
        <View className="flex-row items-center gap-3">
          <View className="flex-1">
            <Text className="text-sm font-semibold">Share these keys with users</Text>
            <Text variant="muted" className="text-[11px] mt-0.5">
              {shared.enabled
                ? 'People without their own key use yours, and you pay for it.'
                : 'Off: everyone needs their own key.'}
            </Text>
          </View>
          <Switch
            value={shared.enabled}
            onValueChange={handleToggle}
            disabled={isLoading}
            accessibilityLabel="Share these keys with users"
            trackColor={{ true: '#059669', false: '#94a3b8' }}
            thumbColor="#ffffff"
          />
        </View>
        {shared.enabled && (
          <View className="gap-2">
            <Text variant="muted" className="text-[11px]">
              Most messages per person in 24 hours
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {LIMITS.map((limit) => {
                const selected = shared.daily_requests === limit;
                return (
                  <Pressable
                    key={limit}
                    onPress={() => save({ dailyRequests: limit })}
                    disabled={isLoading || selected}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    className={`px-3.5 py-2 rounded-full border ${selected ? 'border-emerald-600 bg-emerald-600' : 'border-border bg-card'}`}>
                    <Text className={`text-xs font-semibold ${selected ? 'text-white' : 'text-foreground'}`}>{limit}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
      </CardContent>
    </Card>
  );
}
