import { Eye, EyeOff, KeyRound, PlugZap, Trash2 } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Pressable, Switch, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import {
  credentialBadge,
  formatTestedAt,
  PROVIDER_COLOR,
  TONE_STYLE,
} from '@/lib/ai-format';
import { confirmAction, showAlert } from '@/lib/dialogs';
import { getErrorMessage } from '@/lib/errors';
import {
  useTestAiProviderMutation,
  useUpdateAiProviderMutation,
} from '@/store/api/ai-settings-api';
import { AI_API_KEY_PATTERNS, AI_PROVIDER_LABELS, AiCredentialStatus, AiKeyScope } from '@/types/ai';

/**
 * One provider: replace or remove its key (never shown again after saving),
 * turn it on or off, and test it against the provider.
 */
export function AiProviderCard({ entry, scope }: { entry: AiCredentialStatus; scope: AiKeyScope }) {
  const { provider } = entry;
  const label = AI_PROVIDER_LABELS[provider];
  const keyRule = AI_API_KEY_PATTERNS[provider];

  const [apiKey, setApiKey] = React.useState('');
  const [showKey, setShowKey] = React.useState(false);
  const [keyError, setKeyError] = React.useState<string | null>(null);
  const [testMessage, setTestMessage] = React.useState<{ ok: boolean; text: string } | null>(null);

  const [updateProvider, { isLoading: isSaving }] = useUpdateAiProviderMutation();
  const [testProvider, { isLoading: isTesting }] = useTestAiProviderMutation();

  const badge = credentialBadge(entry);
  const tone = TONE_STYLE[badge.tone];
  const testedAt = formatTestedAt(entry.last_tested_at);
  const busy = isSaving || isTesting;

  const handleSave = async () => {
    const trimmed = apiKey.trim();
    if (!keyRule.pattern.test(trimmed)) {
      setKeyError(keyRule.message);
      return;
    }
    setKeyError(null);
    setTestMessage(null);
    try {
      await updateProvider({ scope, provider, apiKey: trimmed }).unwrap();
      // Clear the field right away: the key is never kept in app state.
      setApiKey('');
      setShowKey(false);
      const result = await testProvider({ provider, scope }).unwrap();
      setTestMessage({ ok: result.ok, text: result.message });
    } catch (err) {
      setKeyError(getErrorMessage(err, 'Could not save the key.'));
    }
  };

  const handleTest = async () => {
    setTestMessage(null);
    try {
      const result = await testProvider({ provider, scope }).unwrap();
      setTestMessage({ ok: result.ok, text: result.message });
    } catch (err) {
      setTestMessage({ ok: false, text: getErrorMessage(err, 'Could not run the test.') });
    }
  };

  const handleToggle = async (enabled: boolean) => {
    try {
      await updateProvider({ scope, provider, enabled }).unwrap();
    } catch (err) {
      showAlert('Could not update provider', getErrorMessage(err, 'Please try again.'));
    }
  };

  const handleRemove = () => {
    confirmAction({
      title: `Remove the ${label} key?`,
      message: scope === 'own'
          ? 'The assistant stops using this provider until you save a new key.'
          : 'People using the shared key lose access to this provider until a new key is saved.',
      confirmText: 'Remove key',
      destructive: true,
      onConfirm: async () => {
        try {
          await updateProvider({ scope, provider, clearApiKey: true }).unwrap();
          setTestMessage(null);
        } catch (err) {
          showAlert('Could not remove the key', getErrorMessage(err, 'Please try again.'));
        }
      },
    });
  };

  return (
    <Card className="border-border">
      <CardContent className="py-4 gap-3">
        {/* Header */}
        <View className="flex-row items-center gap-3">
          <View
            className="h-9 w-9 rounded-xl items-center justify-center"
            style={{ backgroundColor: `${PROVIDER_COLOR[provider]}1f` }}>
            <Icon as={KeyRound} size={16} color={PROVIDER_COLOR[provider]} />
          </View>
          <View className="flex-1">
            <Text className="font-bold text-sm">{label}</Text>
            <Text variant="muted" className="text-[11px]" numberOfLines={1}>
              {entry.configured && entry.last4 ? `Key ending in ••••${entry.last4}` : 'No key saved'}
              {testedAt ? ` · tested ${testedAt}` : ''}
            </Text>
          </View>
          <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: tone.bg }}>
            <Text className="text-[10px] font-bold" style={{ color: tone.fg }}>
              {badge.label}
            </Text>
          </View>
        </View>

        {/* Key input */}
        <View className="gap-1.5">
          <Text variant="small" className="font-semibold text-xs">
            {entry.configured ? 'Replace API key' : 'API key'}
          </Text>
          <View className="flex-row items-center gap-2">
            <View className="flex-1">
              <Input
                value={apiKey}
                onChangeText={(text) => {
                  setApiKey(text);
                  if (keyError) setKeyError(null);
                }}
                placeholder={`Starts with ${keyRule.placeholder}`}
                secureTextEntry={!showKey}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                textContentType="none"
                importantForAutofill="no"
                editable={!busy}
                accessibilityLabel={`${label} API key`}
              />
            </View>
            <Pressable
              onPress={() => setShowKey((value) => !value)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={showKey ? 'Hide key' : 'Show key'}
              className="h-10 w-10 items-center justify-center rounded-md border border-border">
              <Icon as={showKey ? EyeOff : Eye} size={16} className="text-muted-foreground" />
            </Pressable>
          </View>
          {keyError ? (
            <Text className="text-[11px] text-destructive">{keyError}</Text>
          ) : (
            <Text variant="muted" className="text-[11px]">
              Stored encrypted. It cannot be viewed again after saving.
            </Text>
          )}
        </View>

        {testMessage && (
          <View
            className="rounded-xl p-2.5 border"
            style={{
              backgroundColor: testMessage.ok ? TONE_STYLE.success.bg : TONE_STYLE.danger.bg,
              borderColor: 'transparent',
            }}>
            <Text
              className="text-[11px] font-medium"
              style={{ color: testMessage.ok ? TONE_STYLE.success.fg : TONE_STYLE.danger.fg }}>
              {testMessage.text}
            </Text>
          </View>
        )}

        {/* Actions */}
        <View className="flex-row flex-wrap items-center gap-2">
          <Button size="sm" onPress={handleSave} disabled={busy || !apiKey.trim()}>
            {isSaving ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : (
              <Text className="text-xs font-semibold text-primary-foreground">Save key</Text>
            )}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onPress={handleTest}
            disabled={busy || !entry.configured}
            className="flex-row items-center gap-1">
            {isTesting ? (
              <ActivityIndicator size="small" />
            ) : (
              <>
                <Icon as={PlugZap} size={13} className="text-foreground" />
                <Text className="text-xs font-medium">Test</Text>
              </>
            )}
          </Button>
          {entry.configured && (
            <Button
              size="sm"
              variant="ghost"
              onPress={handleRemove}
              disabled={busy}
              accessibilityLabel={`Remove ${label} key`}
              className="flex-row items-center gap-1">
              <Icon as={Trash2} size={13} className="text-destructive" />
              <Text className="text-xs text-destructive">Remove</Text>
            </Button>
          )}

          <View className="flex-row items-center gap-2 ml-auto">
            <Text variant="muted" className="text-[11px]">
              {entry.enabled ? 'On' : 'Off'}
            </Text>
            <Switch
              value={entry.enabled}
              onValueChange={handleToggle}
              disabled={isSaving}
              accessibilityLabel={`Use ${label}`}
              trackColor={{ true: '#059669', false: '#94a3b8' }}
              thumbColor="#ffffff"
            />
          </View>
        </View>
      </CardContent>
    </Card>
  );
}
