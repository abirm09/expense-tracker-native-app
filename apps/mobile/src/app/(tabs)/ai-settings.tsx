import { router } from 'expo-router';
import { ArrowLeft, Bot, ShieldAlert } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AiModelsPanel } from '@/components/ai/ai-models-panel';
import { AiMyModelCard } from '@/components/ai/ai-my-model-card';
import { AiOverview } from '@/components/ai/ai-overview';
import { AiProviderCard } from '@/components/ai/ai-provider-card';
import { AiSharedKeyCard } from '@/components/ai/ai-shared-key-card';
import { HamburgerButton } from '@/components/navigation/hamburger-button';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { getErrorMessage } from '@/lib/errors';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import {
  useGetAiSettingsQuery,
  useGetAiUserSettingsQuery,
  useGetIsAppAdminQuery,
} from '@/store/api/ai-settings-api';
import type { AiUserSettings } from '@/types/ai';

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

function SectionTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <View className="gap-1 pt-1">
      <Text className="font-bold text-base">{title}</Text>
      <Text variant="muted" className="text-[11px]">
        {detail}
      </Text>
    </View>
  );
}

/** Shared keys and the model catalog. Only rendered for the app owner. */
function OwnerSection({ shared }: { shared: AiUserSettings['shared_key'] }) {
  const { data: settings, error, refetch } = useGetAiSettingsQuery();

  if (!settings) {
    return error ? (
      <Notice
        title="Could not load the owner settings"
        message={getErrorMessage(error, 'Please try again.')}
        action={
          <Button size="sm" variant="outline" onPress={() => refetch()} className="mt-2">
            <Text className="text-xs">Try again</Text>
          </Button>
        }
      />
    ) : (
      <ActivityIndicator />
    );
  }

  return (
    <>
      <View className="border-t border-border mt-2" />
      <SectionTitle
        title="Owner: shared keys"
        detail="Separate from your own keys above, and only used when sharing is on."
      />
      <AiSharedKeyCard shared={shared} />
      {settings.providers.map((entry) => (
        <AiProviderCard key={entry.provider} entry={entry} scope="shared" />
      ))}
      <SectionTitle title="Owner: model catalog" detail="The models everyone can choose from, and the app default." />
      <AiOverview settings={settings} />
      <AiModelsPanel settings={settings} />
    </>
  );
}

export default function AiSettingsScreen() {
  const { data: isAdmin } = useGetIsAppAdminQuery();
  const { data: settings, error, isLoading, refetch } = useGetAiUserSettingsQuery();
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const goBack = () => (router.canGoBack() ? router.back() : router.navigate('/profile'));

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <View className="py-16 items-center">
        <ActivityIndicator />
      </View>
    );
  } else if (error || !settings) {
    body = (
      <Notice
        title="Could not load AI settings"
        message={getErrorMessage(error, 'Check that supabase/ai_user_keys_and_tools.sql has been run.')}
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
        <SectionTitle
          title="My API keys"
          detail="Add a key from any one provider. You pay the provider directly, so set a spending limit there. Keys are encrypted and never shown again; the operator of this app's server could technically access them."
        />
        {settings.providers.map((entry) => (
          <AiProviderCard key={entry.provider} entry={entry} scope="own" />
        ))}
        <SectionTitle title="My model" detail="Used by the assistant in this app." />
        <AiMyModelCard settings={settings} />
        {isAdmin && <OwnerSection shared={settings.shared_key} />}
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
            Your API keys and model
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerClassName="p-5 pt-3 pb-28 gap-4 max-w-xl mx-auto w-full"
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        {body}
      </ScrollView>
    </SafeAreaView>
  );
}
