import { Check } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, View } from 'react-native';

import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { formatUsd } from '@/lib/ai-format';
import { showAlert } from '@/lib/dialogs';
import { getErrorMessage } from '@/lib/errors';
import { useSetAiUserModelMutation } from '@/store/api/ai-settings-api';
import { AI_PROVIDER_LABELS, AiUserSettings } from '@/types/ai';

function Choice({
  title,
  detail,
  selected,
  disabled,
  onPress,
}: {
  title: string;
  detail: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || selected}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      className={`flex-row items-center gap-3 px-3 py-2.5 rounded-xl border ${
        selected ? 'border-emerald-600 bg-emerald-500/10' : 'border-border active:bg-muted'
      }`}>
      <View className="flex-1">
        <Text className="text-sm font-semibold" numberOfLines={1}>
          {title}
        </Text>
        <Text variant="muted" className="text-[11px]">
          {detail}
        </Text>
      </View>
      {selected && <Icon as={Check} size={16} color="#059669" />}
    </Pressable>
  );
}

/** Lets the user pick any model they have a key for. */
export function AiMyModelCard({ settings }: { settings: AiUserSettings }) {
  const [setModel, { isLoading }] = useSetAiUserModelMutation();
  const { active, selected_model_id: selectedId } = settings;

  const ownProviders = new Set(settings.providers.filter((p) => p.usable).map((p) => p.provider));
  // Keep the current choice visible even when its key was removed.
  const models = settings.models.filter((m) => ownProviders.has(m.provider) || m.id === selectedId);

  const choose = async (id: string | null) => {
    try {
      await setModel(id).unwrap();
    } catch (err) {
      showAlert('Could not change the model', getErrorMessage(err, 'Please try again.'));
    }
  };

  return (
    <Card className="border-border">
      <CardContent className="py-4 gap-2">
        <View className="pb-1">
          <Text className="text-xs">
            {active ? (
              <>
                The assistant uses <Text className="text-xs font-bold">{active.display_name}</Text> with{' '}
                {active.key_source === 'own' ? 'your key.' : "the app owner's shared key."}
              </>
            ) : (
              'Save an API key above to start using the assistant.'
            )}
          </Text>
          {settings.usage_30d.requests > 0 && (
            <Text variant="muted" className="text-[11px] mt-0.5">
              Last 30 days on your keys: {settings.usage_30d.requests} requests, about{' '}
              {formatUsd(Number(settings.usage_30d.cost_usd).toFixed(4))}. Your provider&apos;s bill is the exact figure.
            </Text>
          )}
        </View>
        <Choice
          title="Automatic"
          detail="The default model for the key you saved"
          selected={selectedId === null}
          disabled={isLoading}
          onPress={() => choose(null)}
        />
        {models.map((model) => (
          <Choice
            key={model.id}
            title={model.display_name}
            detail={`${AI_PROVIDER_LABELS[model.provider]} · ${formatUsd(model.input_price_per_mtok)} in, ${formatUsd(model.output_price_per_mtok)} out per 1M tokens`}
            selected={selectedId === model.id}
            disabled={isLoading}
            onPress={() => choose(model.id)}
          />
        ))}
      </CardContent>
    </Card>
  );
}
