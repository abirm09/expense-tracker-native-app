import { Cpu, LucideIcon, PlugZap, Star, Wallet } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';

import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { formatUsd } from '@/lib/ai-format';
import { AI_PROVIDER_LABELS, AiSettings } from '@/types/ai';

function Tile({
  icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  tone?: 'warning';
}) {
  return (
    <Card className="border-border flex-1 min-w-[150px]">
      <CardContent className="py-3.5 gap-2">
        <View className="flex-row items-center gap-2">
          <View className="h-7 w-7 rounded-lg bg-primary/10 items-center justify-center">
            <Icon as={icon} size={14} className="text-primary" />
          </View>
          <Text variant="muted" className="text-[11px] font-semibold flex-1" numberOfLines={1}>
            {label}
          </Text>
        </View>
        <Text className="text-lg font-bold" numberOfLines={1}>
          {value}
        </Text>
        <Text
          className={tone === 'warning' ? 'text-[11px] text-amber-600 dark:text-amber-400' : 'text-[11px] text-muted-foreground'}
          numberOfLines={2}>
          {detail}
        </Text>
      </CardContent>
    </Card>
  );
}

/** At-a-glance tiles: connected providers, enabled models, the default and the price range. */
export function AiOverview({ settings }: { settings: AiSettings }) {
  const { summary, providers, models } = settings;
  const defaultModel = models.find((model) => model.is_default);
  const enabled = models.filter((model) => model.enabled);
  const cheapest = enabled.length
    ? enabled.reduce((a, b) =>
        Number(a.output_price_per_mtok) <= Number(b.output_price_per_mtok) ? a : b
      )
    : null;

  const connected = providers.filter((entry) => entry.usable).map((entry) => AI_PROVIDER_LABELS[entry.provider]);

  return (
    <View className="flex-row flex-wrap gap-3">
      <Tile
        icon={PlugZap}
        label="Providers connected"
        value={`${summary.providers_connected} of ${providers.length}`}
        detail={connected.length ? connected.join(', ') : 'Add an API key to get started.'}
      />
      <Tile
        icon={Cpu}
        label="Models enabled"
        value={`${summary.models_enabled} of ${summary.models_total}`}
        detail="Only enabled models can be chosen as a default."
      />
      <Tile
        icon={Star}
        label="App default"
        value={defaultModel?.display_name ?? 'None'}
        detail={
          summary.default_ready
            ? 'Ready: the assistant will use this model.'
            : defaultModel
              ? `Add a working ${AI_PROVIDER_LABELS[defaultModel.provider]} key to use it.`
              : 'Pick a default model below.'
        }
        tone={summary.default_ready ? undefined : 'warning'}
      />
      <Tile
        icon={Wallet}
        label="Cheapest output"
        value={cheapest ? formatUsd(cheapest.output_price_per_mtok) : 'n/a'}
        detail={cheapest ? `${cheapest.display_name}, per 1M output tokens` : 'No enabled models.'}
      />
    </View>
  );
}
