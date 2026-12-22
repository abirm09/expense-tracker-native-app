import { Pencil, Plus, Star, Trash2 } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, Switch, View } from 'react-native';

import { AiModelDialog } from '@/components/ai/ai-model-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { formatContext, formatUsd, PROVIDER_COLOR } from '@/lib/ai-format';
import { confirmAction, showAlert } from '@/lib/dialogs';
import { getErrorMessage } from '@/lib/errors';
import {
  useDeleteAiModelMutation,
  useSetDefaultAiModelMutation,
  useUpdateAiModelMutation,
} from '@/store/api/ai-settings-api';
import { AI_PROVIDER_LABELS, AI_PROVIDERS, AiModel, AiProvider, AiSettings } from '@/types/ai';

function Tag({ label, color }: { label: string; color: string }) {
  return (
    <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: `${color}1f` }}>
      <Text className="text-[9px] font-bold" style={{ color }}>
        {label}
      </Text>
    </View>
  );
}

function ModelRow({
  model,
  providerUsable,
  onEdit,
}: {
  model: AiModel;
  providerUsable: boolean;
  onEdit: (model: AiModel) => void;
}) {
  const [updateModel, { isLoading: isUpdating }] = useUpdateAiModelMutation();
  const [setDefault, { isLoading: isSettingDefault }] = useSetDefaultAiModelMutation();
  const [deleteModel, { isLoading: isDeleting }] = useDeleteAiModelMutation();
  const busy = isUpdating || isSettingDefault || isDeleting;
  const isAnyDefault = model.is_default || model.is_provider_default;

  const run = async (action: () => Promise<unknown>, failure: string) => {
    try {
      await action();
    } catch (err) {
      showAlert(failure, getErrorMessage(err, 'Please try again.'));
    }
  };

  const handleToggle = (enabled: boolean) =>
    run(() => updateModel({ id: model.id, changes: { enabled } }).unwrap(), 'Could not update the model');

  const handleDefault = (scope: 'global' | 'provider') =>
    run(() => setDefault({ id: model.id, scope }).unwrap(), 'Could not change the default');

  const handleDelete = () =>
    confirmAction({
      title: `Delete ${model.display_name}?`,
      message: 'This custom model will be removed from the catalog.',
      confirmText: 'Delete',
      destructive: true,
      onConfirm: () => run(() => deleteModel(model.id).unwrap(), 'Could not delete the model'),
    });

  return (
    <View className={`p-3 rounded-xl border border-border gap-2 ${model.enabled ? 'bg-card' : 'bg-muted/40'}`}>
      <View className="flex-row items-start gap-2">
        <View className="flex-1">
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Text className={`text-sm font-bold ${model.enabled ? '' : 'text-muted-foreground'}`}>
              {model.display_name}
            </Text>
            {model.is_default && <Tag label="APP DEFAULT" color="#059669" />}
            {model.is_provider_default && <Tag label="PROVIDER DEFAULT" color={PROVIDER_COLOR[model.provider]} />}
            {model.is_custom && <Tag label="CUSTOM" color="#8b5cf6" />}
          </View>
          <Text variant="muted" className="text-[11px] mt-0.5" numberOfLines={1}>
            {model.model_id}
          </Text>
        </View>
        <Switch
          value={model.enabled}
          onValueChange={handleToggle}
          // A default must stay callable; pick another default first.
          disabled={busy || isAnyDefault}
          accessibilityLabel={`Enable ${model.display_name}`}
          trackColor={{ true: '#059669', false: '#94a3b8' }}
          thumbColor="#ffffff"
        />
      </View>

      <View className="flex-row flex-wrap gap-x-4 gap-y-1">
        <Text className="text-[11px] text-muted-foreground">
          In <Text className="text-[11px] font-semibold text-foreground">{formatUsd(model.input_price_per_mtok)}</Text>
        </Text>
        <Text className="text-[11px] text-muted-foreground">
          Out <Text className="text-[11px] font-semibold text-foreground">{formatUsd(model.output_price_per_mtok)}</Text>
        </Text>
        {model.cached_input_price_per_mtok !== null && (
          <Text className="text-[11px] text-muted-foreground">
            Cached{' '}
            <Text className="text-[11px] font-semibold text-foreground">
              {formatUsd(model.cached_input_price_per_mtok)}
            </Text>
          </Text>
        )}
        <Text className="text-[11px] text-muted-foreground">
          Context <Text className="text-[11px] font-semibold text-foreground">{formatContext(model.context_window)}</Text>
        </Text>
      </View>

      {model.notes ? (
        <Text variant="muted" className="text-[11px]">
          {model.notes}
        </Text>
      ) : null}

      {model.is_default && !providerUsable && (
        <Text className="text-[11px] text-amber-600 dark:text-amber-400">
          Add a working {AI_PROVIDER_LABELS[model.provider]} key so the assistant can use this model.
        </Text>
      )}

      <View className="flex-row flex-wrap gap-1.5">
        {!model.is_default && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !model.enabled}
            onPress={() => handleDefault('global')}
            className="h-8 flex-row items-center gap-1 px-2.5">
            <Icon as={Star} size={12} className="text-foreground" />
            <Text className="text-[11px] font-medium">Make app default</Text>
          </Button>
        )}
        {!model.is_provider_default && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || !model.enabled}
            onPress={() => handleDefault('provider')}
            className="h-8 px-2.5">
            <Text className="text-[11px] text-primary font-medium">Provider default</Text>
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onPress={() => onEdit(model)}
          className="h-8 flex-row items-center gap-1 px-2.5">
          <Icon as={Pencil} size={12} className="text-foreground" />
          <Text className="text-[11px] font-medium">Edit</Text>
        </Button>
        {model.is_custom && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || isAnyDefault}
            onPress={handleDelete}
            className="h-8 flex-row items-center gap-1 px-2.5">
            <Icon as={Trash2} size={12} className="text-destructive" />
            <Text className="text-[11px] text-destructive">Delete</Text>
          </Button>
        )}
      </View>
    </View>
  );
}

/** The model catalog grouped by provider, with defaults, prices and on/off. */
export function AiModelsPanel({ settings }: { settings: AiSettings }) {
  const [filter, setFilter] = React.useState<AiProvider | 'ALL'>('ALL');
  const [dialog, setDialog] = React.useState<{ visible: boolean; model: AiModel | null }>({
    visible: false,
    model: null,
  });

  const usable = new Set(settings.providers.filter((entry) => entry.usable).map((entry) => entry.provider));
  const groups = AI_PROVIDERS.filter((provider) => filter === 'ALL' || filter === provider).map((provider) => ({
    provider,
    models: settings.models.filter((model) => model.provider === provider),
  }));

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <View className="flex-row items-center justify-between">
          <View className="flex-1 pr-2">
            <CardTitle className="text-base font-bold">Models & pricing</CardTitle>
            <Text variant="muted" className="text-[11px]">
              USD per one million tokens. Edited prices are kept on re-runs.
            </Text>
          </View>
          <Button
            size="sm"
            onPress={() => setDialog({ visible: true, model: null })}
            className="flex-row items-center gap-1">
            <Icon as={Plus} size={13} className="text-primary-foreground" />
            <Text className="text-xs font-semibold text-primary-foreground">Add</Text>
          </Button>
        </View>
      </CardHeader>
      <CardContent className="gap-3 pt-1">
        <View className="flex-row bg-muted p-1 rounded-xl gap-1">
          {(['ALL', ...AI_PROVIDERS] as const).map((value) => {
            const active = filter === value;
            return (
              <Pressable
                key={value}
                onPress={() => setFilter(value)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                className={`flex-1 items-center py-1.5 rounded-lg ${active ? 'bg-card border border-border' : ''}`}>
                <Text className={`text-[11px] font-bold ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                  {value === 'ALL' ? 'All' : AI_PROVIDER_LABELS[value].split(' ')[0]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {groups.map(({ provider, models }) => (
          <View key={provider} className="gap-2">
            <View className="flex-row items-center gap-2 pt-1">
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: PROVIDER_COLOR[provider] }} />
              <Text className="text-xs font-bold">{AI_PROVIDER_LABELS[provider]}</Text>
              <Text variant="muted" className="text-[11px]">
                {usable.has(provider) ? 'connected' : 'no usable key'}
              </Text>
            </View>
            {models.length === 0 ? (
              <Text variant="muted" className="text-[11px]">
                No models yet.
              </Text>
            ) : (
              models.map((model) => (
                <ModelRow
                  key={model.id}
                  model={model}
                  providerUsable={usable.has(model.provider)}
                  onEdit={(target) => setDialog({ visible: true, model: target })}
                />
              ))
            )}
          </View>
        ))}
      </CardContent>

      <AiModelDialog
        visible={dialog.visible}
        model={dialog.model}
        defaultProvider={filter === 'ALL' ? 'ANTHROPIC' : filter}
        onClose={() => setDialog((prev) => ({ ...prev, visible: false }))}
      />
    </Card>
  );
}
