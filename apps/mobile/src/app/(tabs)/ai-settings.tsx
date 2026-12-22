import { router } from 'expo-router';
import { ArrowLeft, Bot, ShieldAlert } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AiModelsPanel } from '@/components/ai/ai-models-panel';
import { AiOverview } from '@/components/ai/ai-overview';
import { AiProviderCard } from '@/components/ai/ai-provider-card';
import { HamburgerButton } from '@/components/navigation/hamburger-button';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { getErrorMessage } from '@/lib/errors';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { useGetAiSettingsQuery, useGetIsAppAdminQuery } from '@/store/api/ai-settings-api';

function Notice({ title, message, action }: { title: string; message: string; action?: React.ReactNode }) {
  return (
    <Card className="border-border">
      <CardContent className="py-6 items-center gap-2">
        <View className="h-12 w-12 rounded-2xl bg-muted items-center justify-center">
          <Icon as={ShieldAlert} size={22} className="text-muted-foreground" />
        </View>
        <Text className="font-bold text-sm text-center">{title}</Text>
        <Text variant="muted" className="text-xs text-center">
          {message}
        </Text>
        {action}
      </CardContent>
    </Card>
  );
}

export default function AiSettingsScreen() {
  const { data: isAdmin, isLoading: isCheckingAdmin } = useGetIsAppAdminQuery();
  const {
    data: settings,
    error,
    isLoading,
    refetch,
  } = useGetAiSettingsQuery(undefined, { skip: !isAdmin });
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const goBack = () => (router.canGoBack() ? router.back() : router.navigate('/profile'));

  let body: React.ReactNode;
  if (isCheckingAdmin || (isAdmin && isLoading)) {
    body = (
      <View className="py-16 items-center">
        <ActivityIndicator />
      </View>
    );
  } else if (!isAdmin) {
    body = (
      <Notice
        title="Owner access only"
        message="AI providers, API keys and model pricing are managed by the app owner. Add your account to public.app_admins after running supabase/ai_settings.sql."
      />
    );
  } else if (error || !settings) {
    body = (
      <Notice
        title="Could not load AI settings"
        message={getErrorMessage(error, 'Check that supabase/ai_settings.sql has been run.')}
        action={
          <Button size="sm" variant="outline" onPress={() => refetch()} className="mt-2">
            <Text className="text-xs">Try again</Text>
          </Button>
        }
      />
    );
  } else {
    body = (
      <>
        <AiOverview settings={settings} />
        <View className="gap-1 pt-1">
          <Text className="font-bold text-base">Providers</Text>
          <Text variant="muted" className="text-[11px]">
            One API key per provider. Keys are write-only and stored encrypted in Supabase Vault.
          </Text>
        </View>
        {settings.providers.map((entry) => (
          <AiProviderCard key={entry.provider} entry={entry} />
        ))}
        <AiModelsPanel settings={settings} />
      </>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'left', 'right']}>
      <View className="px-5 pt-3 pb-2 flex-row items-center gap-3 border-b border-border/40">
        <HamburgerButton />
        <Pressable
          onPress={goBack}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Back"
          className="h-8 w-8 items-center justify-center rounded-full bg-muted">
          <Icon as={ArrowLeft} size={16} className="text-foreground" />
        </Pressable>
        <View className="flex-1">
          <View className="flex-row items-center gap-1.5">
            <Icon as={Bot} size={16} className="text-primary" />
            <Text variant="h3" className="font-bold" numberOfLines={1}>
              AI Settings
            </Text>
          </View>
          <Text variant="muted" className="text-xs" numberOfLines={1}>
            Providers, API keys, models and pricing
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerClassName="p-5 pt-3 pb-28 gap-4 max-w-xl mx-auto w-full"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          isAdmin ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined
        }>
        {body}
      </ScrollView>
    </SafeAreaView>
  );
}
