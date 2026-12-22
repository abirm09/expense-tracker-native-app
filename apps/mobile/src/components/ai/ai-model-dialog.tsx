import { X } from 'lucide-react-native';
import * as React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { estimateCost, formatEstimate } from '@/lib/ai-format';
import { getErrorMessage } from '@/lib/errors';
import { useCreateAiModelMutation, useUpdateAiModelMutation } from '@/store/api/ai-settings-api';
import {
  AI_MODEL_ID_PATTERN,
  AI_PRICE_PATTERN,
  AI_PROVIDER_LABELS,
  AI_PROVIDERS,
  AiModel,
  AiModelUpdate,
  AiProvider,
} from '@/types/ai';

interface FormState {
  provider: AiProvider;
  modelId: string;
  displayName: string;
  input: string;
  output: string;
  cached: string;
  context: string;
  notes: string;
  enabled: boolean;
}

type FieldErrors = Partial<Record<keyof FormState, string>>;

function initialState(model: AiModel | null, provider: AiProvider): FormState {
  return {
    provider: model?.provider ?? provider,
    modelId: model?.model_id ?? '',
    displayName: model?.display_name ?? '',
    input: model?.input_price_per_mtok ?? '',
    output: model?.output_price_per_mtok ?? '',
    cached: model?.cached_input_price_per_mtok ?? '',
    context: model?.context_window ? String(model.context_window) : '',
    notes: model?.notes ?? '',
    enabled: model?.enabled ?? true,
  };
}

function validate(form: FormState, isEditing: boolean): FieldErrors {
  const errors: FieldErrors = {};
  if (!isEditing && !AI_MODEL_ID_PATTERN.test(form.modelId.trim())) {
    errors.modelId = 'Use the exact model ID from the provider: letters, numbers and . _ : / -';
  }
  const name = form.displayName.trim();
  if (!name || name.length > 80) errors.displayName = 'Enter a name (up to 80 characters).';
  const price = 'Non-negative, up to 4 decimals (e.g. 2.5)';
  if (!AI_PRICE_PATTERN.test(form.input.trim())) errors.input = price;
  if (!AI_PRICE_PATTERN.test(form.output.trim())) errors.output = price;
  if (form.cached.trim() && !AI_PRICE_PATTERN.test(form.cached.trim())) errors.cached = price;
  if (form.context.trim()) {
    const value = Number(form.context.trim());
    if (!/^\d+$/.test(form.context.trim()) || value < 1 || value > 100_000_000) {
      errors.context = 'A whole number of tokens up to 100,000,000.';
    }
  }
  if (form.notes.length > 500) errors.notes = 'Up to 500 characters.';
  return errors;
}

export interface AiModelDialogProps {
  visible: boolean;
  onClose: () => void;
  /** Edit this model; null adds a custom model. */
  model: AiModel | null;
  defaultProvider?: AiProvider;
}

/** Add a custom model or edit a model's name, prices and notes. */
export function AiModelDialog({ visible, onClose, model, defaultProvider = 'ANTHROPIC' }: AiModelDialogProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const isEditing = Boolean(model);

  const [form, setForm] = React.useState<FormState>(() => initialState(model, defaultProvider));
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [apiError, setApiError] = React.useState<string | null>(null);

  // Reset whenever the sheet opens for a (possibly different) model.
  const [openedFor, setOpenedFor] = React.useState<string | null>(null);
  const openKey = visible ? (model?.id ?? `new:${defaultProvider}`) : null;
  if (openKey !== openedFor) {
    setOpenedFor(openKey);
    if (openKey) {
      setForm(initialState(model, defaultProvider));
      setErrors({});
      setApiError(null);
    }
  }

  const [createModel, { isLoading: isCreating }] = useCreateAiModelMutation();
  const [updateModel, { isLoading: isUpdating }] = useUpdateAiModelMutation();
  const busy = isCreating || isUpdating;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const preview =
    AI_PRICE_PATTERN.test(form.input.trim()) && AI_PRICE_PATTERN.test(form.output.trim())
      ? formatEstimate(
          estimateCost(
            { input_price_per_mtok: form.input.trim(), output_price_per_mtok: form.output.trim() },
            1_000_000,
            200_000
          )
        )
      : null;

  const handleSubmit = async () => {
    const nextErrors = validate(form, isEditing);
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;
    setApiError(null);

    const cached = form.cached.trim() || null;
    const context = form.context.trim() ? Number(form.context.trim()) : null;
    const notes = form.notes.trim() || null;

    try {
      if (model) {
        // Send only what changed so the audit log stays meaningful.
        const changes: AiModelUpdate = {};
        if (form.displayName.trim() !== model.display_name) changes.display_name = form.displayName.trim();
        if (form.input.trim() !== model.input_price_per_mtok) changes.input_price_per_mtok = form.input.trim();
        if (form.output.trim() !== model.output_price_per_mtok) changes.output_price_per_mtok = form.output.trim();
        if (cached !== model.cached_input_price_per_mtok) changes.cached_input_price_per_mtok = cached;
        if (context !== model.context_window) changes.context_window = context;
        if (notes !== model.notes) changes.notes = notes;
        if (form.enabled !== model.enabled) changes.enabled = form.enabled;
        if (Object.keys(changes).length > 0) {
          await updateModel({ id: model.id, changes }).unwrap();
        }
      } else {
        await createModel({
          provider: form.provider,
          model_id: form.modelId.trim(),
          display_name: form.displayName.trim(),
          input_price_per_mtok: form.input.trim(),
          output_price_per_mtok: form.output.trim(),
          cached_input_price_per_mtok: cached,
          context_window: context,
          notes,
          enabled: form.enabled,
        }).unwrap();
      }
      onClose();
    } catch (err) {
      setApiError(getErrorMessage(err, 'Could not save the model.'));
    }
  };

  const field = (
    key: keyof FormState,
    label: string,
    props: React.ComponentProps<typeof Input> & { hint?: string }
  ) => {
    const { hint, ...inputProps } = props;
    return (
      <View className="gap-1.5">
        <Text variant="small" className="font-semibold text-xs">
          {label}
        </Text>
        <Input
          value={String(form[key] ?? '')}
          onChangeText={(text) => set(key, text as never)}
          editable={!busy}
          autoCapitalize="none"
          autoCorrect={false}
          {...inputProps}
        />
        {errors[key] ? (
          <Text className="text-[11px] text-destructive">{errors[key]}</Text>
        ) : hint ? (
          <Text variant="muted" className="text-[11px]">
            {hint}
          </Text>
        ) : null}
      </View>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/50">
        <View
          className="bg-card rounded-t-3xl border-t border-border overflow-hidden w-full max-w-xl self-center"
          style={{ maxHeight: Math.round(height * 0.9), paddingBottom: Math.max(insets.bottom, 16) }}>
          <View className="flex-row items-center justify-between px-6 pt-5 pb-4 border-b border-border">
            <View className="flex-1 pr-2">
              <Text variant="h4" className="font-bold" numberOfLines={1}>
                {isEditing ? 'Edit model' : 'Add custom model'}
              </Text>
              <Text variant="muted" className="text-xs" numberOfLines={1}>
                {isEditing
                  ? `${AI_PROVIDER_LABELS[form.provider]} · ${form.modelId}`
                  : 'Prices are USD per one million tokens'}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close"
              className="h-8 w-8 items-center justify-center rounded-full bg-muted">
              <Icon as={X} size={16} className="text-muted-foreground" />
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            className="px-6"
            contentContainerStyle={{ paddingTop: 16, paddingBottom: 24, gap: 14 }}>
            {apiError && (
              <View className="bg-destructive/10 border border-destructive/20 rounded-xl p-3">
                <Text className="text-xs text-destructive font-medium">{apiError}</Text>
              </View>
            )}

            {!isEditing && (
              <View className="gap-1.5">
                <Text variant="small" className="font-semibold text-xs">
                  Provider
                </Text>
                <View className="flex-row bg-muted p-1 rounded-xl gap-1">
                  {AI_PROVIDERS.map((provider) => {
                    const active = form.provider === provider;
                    return (
                      <Pressable
                        key={provider}
                        onPress={() => set('provider', provider)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        className={`flex-1 items-center py-2 rounded-lg ${active ? 'bg-card border border-border' : ''}`}>
                        <Text className={`text-[11px] font-bold ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {AI_PROVIDER_LABELS[provider].split(' ')[0]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {!isEditing &&
              field('modelId', 'Model ID', {
                placeholder: 'e.g. claude-sonnet-5-5',
                hint: 'The exact ID from the provider. It cannot be changed later.',
              })}
            {field('displayName', 'Display name', { placeholder: 'e.g. Claude Sonnet 5.5', autoCapitalize: 'words' })}

            <View className="flex-row gap-3">
              <View className="flex-1">
                {field('input', 'Input $ / 1M', { placeholder: '2', keyboardType: 'decimal-pad' })}
              </View>
              <View className="flex-1">
                {field('output', 'Output $ / 1M', { placeholder: '10', keyboardType: 'decimal-pad' })}
              </View>
            </View>
            <View className="flex-row gap-3">
              <View className="flex-1">
                {field('cached', 'Cached input $ / 1M', { placeholder: 'Optional', keyboardType: 'decimal-pad' })}
              </View>
              <View className="flex-1">
                {field('context', 'Context window', { placeholder: 'Optional', keyboardType: 'number-pad' })}
              </View>
            </View>

            {preview && (
              <Text variant="muted" className="text-[11px]">
                About {preview} for 1M input + 200K output tokens.
              </Text>
            )}

            {field('notes', 'Notes', { placeholder: 'Optional', multiline: true, autoCapitalize: 'sentences', className: 'h-20 py-2' })}

            <View className="flex-row items-center justify-between rounded-xl border border-border p-3">
              <View className="flex-1 pr-3">
                <Text className="text-sm font-semibold">Enabled</Text>
                <Text variant="muted" className="text-[11px]">
                  Disabled models cannot be used or chosen as a default.
                </Text>
              </View>
              <Switch
                value={form.enabled}
                onValueChange={(value) => set('enabled', value)}
                disabled={busy || Boolean(model?.is_default || model?.is_provider_default)}
                trackColor={{ true: '#059669', false: '#94a3b8' }}
                thumbColor="#ffffff"
              />
            </View>
          </ScrollView>

          <View className="flex-row gap-3 px-6 pt-3 border-t border-border">
            <Button variant="outline" className="flex-1" onPress={onClose} disabled={busy}>
              <Text>Cancel</Text>
            </Button>
            <Button className="flex-1" onPress={handleSubmit} disabled={busy}>
              {busy ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Text className="text-primary-foreground font-semibold">
                  {isEditing ? 'Save changes' : 'Add model'}
                </Text>
              )}
            </Button>
          </View>
        </View>
      </View>
    </Modal>
  );
}
