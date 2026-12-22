import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  StickyNote,
  Tag,
  Users,
  Wallet,
  X,
} from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { showAlert } from '@/lib/dialogs';
import { getErrorMessage } from '@/lib/errors';
import { formatBDT } from '@/lib/format-currency';
import { useAppDispatch } from '@/store';
import { useResolveAiActionMutation } from '@/store/api/ai-assistant-api';
import { updateChatAction } from '@/store/slices/ai-assistant-slice';
import type { AiAction } from '@/types/ai';

const DEBT_LABELS = {
  receivable: 'You lent',
  payable: 'You borrowed',
  receivable_payment: 'Repaid to you',
  payable_payment: 'You repaid',
};

function describe(action: AiAction) {
  switch (action.kind) {
    case 'income':
      return { label: 'New income', sign: '+', accent: '#059669', icon: ArrowDownLeft };
    case 'expense':
      return { label: 'New expense', sign: '-', accent: '#e11d48', icon: ArrowUpRight };
    case 'transfer':
      return { label: 'Transfer', sign: '', accent: '#2563eb', icon: ArrowLeftRight };
    case 'debt': {
      const moneyIn = action.debt_type === 'payable' || action.debt_type === 'receivable_payment';
      return {
        label: action.debt_type ? DEBT_LABELS[action.debt_type] : 'Lend & borrow',
        sign: moneyIn ? '+' : '-',
        accent: '#d97706',
        icon: Users,
      };
    }
  }
}

function Row({ icon, label, value }: { icon: typeof Tag; label: string; value: string }) {
  return (
    <View className="flex-row items-center gap-2.5 py-1.5">
      <Icon as={icon} size={14} className="text-muted-foreground" />
      <Text variant="muted" className="text-xs w-16">
        {label}
      </Text>
      <Text className="text-xs font-semibold text-foreground flex-1" numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

/** An entry the AI prepared. Nothing reaches the ledger until the user presses Save. */
export function AiActionCard({ action }: { action: AiAction }) {
  const dispatch = useAppDispatch();
  const [resolveAction, { isLoading }] = useResolveAiActionMutation();
  const { label, sign, accent, icon } = describe(action);

  const resolve = async (approve: boolean) => {
    try {
      // The entry can be shown in a chat and under AI Tools; keep both in step.
      dispatch(updateChatAction(await resolveAction({ id: action.id, approve }).unwrap()));
    } catch (err) {
      showAlert(approve ? 'Not saved' : 'Not discarded', getErrorMessage(err, 'Please try again.'));
    }
  };

  return (
    <View
      className={`mt-2 rounded-2xl border bg-card overflow-hidden ${action.status === 'discarded' ? 'opacity-60' : ''}`}
      style={{ borderColor: `${accent}40` }}>
      <View className="px-3.5 py-2.5 flex-row items-center gap-2" style={{ backgroundColor: `${accent}12` }}>
        <View className="h-7 w-7 rounded-full items-center justify-center" style={{ backgroundColor: `${accent}22` }}>
          <Icon as={icon} size={14} color={accent} />
        </View>
        <Text className="text-xs font-bold flex-1" style={{ color: accent }} numberOfLines={1}>
          {label}
          {action.source === 'mcp' && action.client_name ? ` · from ${action.client_name}` : ''}
        </Text>
        {action.status === 'saved' && (
          <View className="flex-row items-center gap-1">
            <Icon as={Check} size={12} color="#059669" />
            <Text className="text-[11px] font-semibold text-emerald-600">Saved</Text>
          </View>
        )}
        {action.status === 'discarded' && (
          <Text variant="muted" className="text-[11px] font-semibold">
            Discarded
          </Text>
        )}
      </View>

      <View className="px-3.5 pt-2.5 pb-1">
        <Text className="text-2xl font-extrabold" style={{ color: accent }} numberOfLines={1} adjustsFontSizeToFit>
          {sign}
          {formatBDT(action.amount)}
        </Text>
        <Text className="text-sm font-semibold text-foreground mt-0.5" numberOfLines={2}>
          {action.title}
        </Text>
        <View className="mt-1.5 border-t border-border/60 pt-1">
          {(action.kind === 'income' || action.kind === 'expense') && (
            <Row icon={Tag} label="Category" value={action.category_name ?? 'None'} />
          )}
          {action.kind === 'debt' && <Row icon={Users} label="Contact" value={action.contact_name ?? '-'} />}
          <Row icon={Wallet} label={action.kind === 'transfer' ? 'From' : 'Account'} value={action.account_name ?? '-'} />
          {action.kind === 'transfer' && <Row icon={Wallet} label="To" value={action.to_account_name ?? '-'} />}
          <Row icon={CalendarDays} label="Date" value={action.date} />
          {action.notes ? <Row icon={StickyNote} label="Note" value={action.notes} /> : null}
        </View>
      </View>

      {action.status === 'pending' && (
        <View className="px-3.5 pb-3 pt-1 flex-row gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={isLoading}
            onPress={() => resolve(false)}
            accessibilityLabel={`Discard ${action.title}`}
            className="flex-1 flex-row items-center gap-1.5 h-9">
            <Icon as={X} size={14} className="text-foreground" />
            <Text className="text-xs font-semibold">Discard</Text>
          </Button>
          <Button
            size="sm"
            disabled={isLoading}
            onPress={() => resolve(true)}
            accessibilityLabel={`Save ${action.title}`}
            className="flex-1 flex-row items-center gap-1.5 h-9"
            style={{ backgroundColor: accent }}>
            <Icon as={Check} size={14} color="#ffffff" />
            <Text className="text-xs font-semibold text-white">Save</Text>
          </Button>
        </View>
      )}
    </View>
  );
}
