import { ArrowDownLeft, ArrowUpRight, CalendarDays, Check, Tag, Wallet, X } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { formatBDT } from '@/lib/format-currency';
import type { TransactionDraft } from '@/store/slices/ai-assistant-slice';

function Row({ icon, label, value }: { icon: typeof Tag; label: string; value: string }) {
  return (
    <View className="flex-row items-center gap-2.5 py-1.5">
      <Icon as={icon} size={14} className="text-muted-foreground" />
      <Text variant="muted" className="text-xs w-16">
        {label}
      </Text>
      <Text className="text-xs font-semibold text-foreground flex-1" numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

interface TransactionDraftCardProps {
  draft: TransactionDraft;
  onDiscard: () => void;
}

/**
 * The entry the assistant wants to create. Saving is disabled in the preview:
 * once the backend exists, "Save" will create the transaction.
 */
export function TransactionDraftCard({ draft, onDiscard }: TransactionDraftCardProps) {
  const isIncome = draft.kind === 'income';
  const accent = isIncome ? '#059669' : '#e11d48';
  const discarded = draft.status === 'discarded';

  return (
    <View
      className={`mt-2 rounded-2xl border bg-card overflow-hidden ${discarded ? 'opacity-60' : ''}`}
      style={{ borderColor: `${accent}40` }}>
      <View className="px-3.5 py-2.5 flex-row items-center gap-2" style={{ backgroundColor: `${accent}12` }}>
        <View className="h-7 w-7 rounded-full items-center justify-center" style={{ backgroundColor: `${accent}22` }}>
          <Icon as={isIncome ? ArrowDownLeft : ArrowUpRight} size={14} color={accent} />
        </View>
        <Text className="text-xs font-bold flex-1" style={{ color: accent }}>
          {isIncome ? 'New income' : 'New expense'}
        </Text>
        {draft.status === 'saved' && (
          <View className="flex-row items-center gap-1">
            <Icon as={Check} size={12} color="#059669" />
            <Text className="text-[11px] font-semibold text-emerald-600">Saved</Text>
          </View>
        )}
        {discarded && (
          <Text variant="muted" className="text-[11px] font-semibold">
            Discarded
          </Text>
        )}
      </View>

      <View className="px-3.5 pt-2.5 pb-1">
        <Text className="text-2xl font-extrabold" style={{ color: accent }} numberOfLines={1} adjustsFontSizeToFit>
          {isIncome ? '+' : '-'}
          {formatBDT(draft.amount)}
        </Text>
        <Text className="text-sm font-semibold text-foreground mt-0.5" numberOfLines={2}>
          {draft.title}
        </Text>
        <View className="mt-1.5 border-t border-border/60 pt-1">
          <Row icon={Tag} label="Category" value={draft.categoryName ?? 'Choose a category'} />
          <Row icon={Wallet} label="Account" value={draft.accountName ?? 'Choose an account'} />
          <Row icon={CalendarDays} label="Date" value={draft.date} />
        </View>
      </View>

      {draft.status === 'pending' && (
        <View className="px-3.5 pb-3 pt-1 gap-2">
          <View className="flex-row gap-2">
            <Button
              variant="outline"
              size="sm"
              onPress={onDiscard}
              accessibilityLabel="Discard this entry"
              className="flex-1 flex-row items-center gap-1.5 h-9">
              <Icon as={X} size={14} className="text-foreground" />
              <Text className="text-xs font-semibold">Discard</Text>
            </Button>
            <Button
              size="sm"
              disabled
              accessibilityLabel="Save entry, available when the assistant goes live"
              className="flex-1 flex-row items-center gap-1.5 h-9"
              style={{ backgroundColor: accent }}>
              <Icon as={Check} size={14} color="#ffffff" />
              <Text className="text-xs font-semibold text-white">Save</Text>
            </Button>
          </View>
          <Text variant="muted" className="text-[10px] text-center">
            Saving from chat turns on when the AI assistant goes live.
          </Text>
        </View>
      )}
    </View>
  );
}
