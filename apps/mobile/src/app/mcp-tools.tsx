import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Link2,
  ListChecks,
  LucideIcon,
  Plug,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AiActionCard } from '@/components/ai-chat/ai-action-card';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { confirmAction, showAlert } from '@/lib/dialogs';
import { getErrorMessage } from '@/lib/errors';
import { formatBDT } from '@/lib/format-currency';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import {
  useCreateMcpTokenMutation,
  useGetMcpSettingsQuery,
  useRevokeMcpTokenMutation,
  useUpdateMcpSettingsMutation,
} from '@/store/api/ai-assistant-api';
import type { McpSettingsUpdate, McpToken, McpToolId } from '@/types/ai';

const GREEN = '#059669';

interface ToolInfo {
  id: McpToolId;
  name: string;
  description: string;
  icon: LucideIcon;
  writes: boolean;
}

const READ_TOOLS: ToolInfo[] = [
  { id: 'list_accounts', name: 'See accounts', description: 'Names and balances of your cash, bank and wallets', icon: Wallet, writes: false },
  { id: 'list_categories', name: 'See categories', description: 'Your expense and income categories', icon: Tag, writes: false },
  { id: 'list_contacts', name: 'See lending contacts', description: 'People you lend to or borrow from, and what is owed', icon: Users, writes: false },
  { id: 'get_summary', name: 'Spending summary', description: 'Totals by month and category', icon: BarChart3, writes: false },
  { id: 'search_transactions', name: 'Search transactions', description: 'Find past entries by title, date or amount', icon: Search, writes: false },
];

const WRITE_TOOLS: ToolInfo[] = [
  { id: 'add_expense', name: 'Add expenses', description: 'Create a new expense in one of your accounts', icon: ListChecks, writes: true },
  { id: 'add_income', name: 'Add income', description: 'Record salary, payments and other income', icon: ListChecks, writes: true },
  { id: 'transfer_money', name: 'Transfer between accounts', description: 'Move money, e.g. Bank to bKash', icon: ArrowLeftRight, writes: true },
  { id: 'record_lend_borrow', name: 'Lend & borrow', description: 'Record money you lend or borrow', icon: Users, writes: true },
];

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

const CLIENTS = [
  {
    id: 'claude',
    name: 'Claude',
    steps: [
      'Create an access token above and copy it',
      'In Claude, open Settings → Connectors and choose "Add custom connector"',
      'Paste the server URL',
      'Add a request header named Authorization with the value: Bearer, a space, then your token',
    ],
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    steps: ['Create an access token above and copy it', 'Run this command with your token in place of YOUR_TOKEN'],
    command: true,
  },
  {
    id: 'other',
    name: 'Other MCP apps',
    steps: [
      'Add a remote MCP server (Streamable HTTP) with the server URL',
      'Send the header "Authorization: Bearer YOUR_TOKEN"',
      'ChatGPT is not supported yet: its connectors need OAuth sign-in and cannot send a token',
    ],
  },
];

const LIMITS: { value: number | null; label: string }[] = [
  { value: 5000, label: formatBDT(5000, { decimals: 0 }) },
  { value: 20000, label: formatBDT(20000, { decimals: 0 }) },
  { value: 50000, label: formatBDT(50000, { decimals: 0 }) },
  { value: null, label: 'No limit' },
];

function serverUrl(): string {
  const base = (process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://your-project.supabase.co').replace(/\/+$/, '');
  return `${base}/functions/v1/mcp`;
}

function SectionTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View className="px-1 pt-1">
      <Text className="font-bold text-base">{title}</Text>
      {subtitle ? (
        <Text variant="muted" className="text-xs mt-0.5">
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

function ToolRow({ tool, enabled, onChange }: { tool: ToolInfo; enabled: boolean; onChange: (value: boolean) => void }) {
  return (
    <View className="flex-row items-center gap-3 py-3">
      <View className="h-9 w-9 rounded-xl bg-muted items-center justify-center">
        <Icon as={tool.icon} size={16} className="text-foreground" />
      </View>
      <View className="flex-1">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-sm font-semibold text-foreground shrink" numberOfLines={1}>
            {tool.name}
          </Text>
          {tool.writes && (
            <View className="px-1.5 py-0.5 rounded bg-amber-500/15">
              <Text className="text-[9px] font-bold text-amber-700 dark:text-amber-400">CHANGES DATA</Text>
            </View>
          )}
        </View>
        <Text variant="muted" className="text-[11px] mt-0.5">
          {tool.description}
        </Text>
      </View>
      <Switch
        value={enabled}
        onValueChange={onChange}
        accessibilityLabel={`Allow AI to ${tool.name.toLowerCase()}`}
        trackColor={{ true: GREEN, false: '#94a3b8' }}
        thumbColor="#ffffff"
      />
    </View>
  );
}

const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function CopyBox({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      if (!(await Clipboard.setStringAsync(text))) throw new Error();
      setCopied(true);
    } catch {
      showAlert('Could not copy', 'Select the text and copy it yourself.');
    }
  };

  return (
    <View className="gap-2">
      <View className="rounded-xl border border-dashed border-border bg-muted/40 px-3 py-2.5">
        <Text className="text-xs text-foreground" selectable style={{ fontFamily: MONO }}>
          {text}
        </Text>
      </View>
      <Button
        size="sm"
        variant="outline"
        onPress={copy}
        accessibilityLabel={`Copy ${label}`}
        className="self-start flex-row items-center gap-1.5">
        <Icon as={Copy} size={13} className="text-foreground" />
        <Text className="text-xs">{copied ? 'Copied' : 'Copy'}</Text>
      </Button>
    </View>
  );
}

/** Creates access tokens and lists the apps that hold one. */
function ConnectedApps({ tokens }: { tokens: McpToken[] }) {
  const [name, setName] = React.useState('');
  const [newToken, setNewToken] = React.useState<string | null>(null);
  const [createToken, { isLoading: creating }] = useCreateMcpTokenMutation();
  const [revokeToken, { isLoading: revoking }] = useRevokeMcpTokenMutation();

  const create = async () => {
    try {
      const { token } = await createToken(name.trim()).unwrap();
      setNewToken(token);
      setName('');
    } catch (err) {
      showAlert('Could not create the token', getErrorMessage(err, 'Please try again.'));
    }
  };

  const revoke = (token: McpToken) =>
    confirmAction({
      title: `Disconnect ${token.name}?`,
      message: 'Its access token stops working at once.',
      confirmText: 'Disconnect',
      destructive: true,
      onConfirm: async () => {
        try {
          await revokeToken(token.id).unwrap();
          setNewToken(null);
        } catch (err) {
          showAlert('Could not disconnect', getErrorMessage(err, 'Please try again.'));
        }
      },
    });

  return (
    <Card className="border-border">
      <CardContent className="py-4 gap-3">
        {newToken ? (
          <View className="gap-2">
            <Text className="text-sm font-semibold">Copy your token now</Text>
            <Text variant="muted" className="text-[11px]">
              It is shown only once. Treat it like a password: whoever has it can use the tools you turned on.
            </Text>
            <CopyBox text={newToken} label="access token" />
            <Button size="sm" onPress={() => setNewToken(null)} style={{ backgroundColor: GREEN }}>
              <Text className="text-xs font-semibold text-white">I copied it</Text>
            </Button>
          </View>
        ) : (
          <View className="flex-row items-center gap-2">
            <Input
              value={name}
              onChangeText={setName}
              placeholder="App name, e.g. Claude"
              accessibilityLabel="App name"
              maxLength={60}
              className="flex-1"
            />
            <Button
              onPress={create}
              disabled={creating || !name.trim()}
              className="flex-row items-center gap-1.5"
              style={{ backgroundColor: GREEN }}>
              <Icon as={KeyRound} size={14} color="#ffffff" />
              <Text className="text-xs font-semibold text-white">Create token</Text>
            </Button>
          </View>
        )}

        {tokens.map((token) => (
          <View key={token.id} className="flex-row items-center gap-3 border-t border-border/60 pt-3">
            <Icon as={Plug} size={16} className="text-muted-foreground" />
            <View className="flex-1">
              <Text className="text-sm font-semibold" numberOfLines={1}>
                {token.name}
              </Text>
              <Text variant="muted" className="text-[11px]">
                Ends in {token.last4} · {token.last_used_at ? `last used ${formatDay(token.last_used_at)}` : 'never used'} ·{' '}
                {token.expired ? 'expired' : `expires ${formatDay(token.expires_at)}`}
              </Text>
            </View>
            <Pressable
              onPress={() => revoke(token)}
              disabled={revoking}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Disconnect ${token.name}`}
              className="h-8 w-8 items-center justify-center rounded-full active:bg-muted">
              <Icon as={Trash2} size={15} className="text-muted-foreground" />
            </Pressable>
          </View>
        ))}
      </CardContent>
    </Card>
  );
}

export default function McpToolsScreen() {
  const { data: mcp, error, isLoading, refetch } = useGetMcpSettingsQuery(undefined, {
    // MCP apps add entries while this screen is closed.
    refetchOnMountOrArgChange: true,
  });
  const { refreshing, onRefresh } = usePullToRefresh(refetch);
  const [updateMcp] = useUpdateMcpSettingsMutation();
  const [openClient, setOpenClient] = React.useState<string | null>('claude');
  const url = serverUrl();

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/ai-chat'));

  const save = async (changes: McpSettingsUpdate) => {
    try {
      await updateMcp(changes).unwrap();
    } catch (err) {
      showAlert('Could not save the setting', getErrorMessage(err, 'Please try again.'));
    }
  };
  const toggle = (id: McpToolId) => (value: boolean) => save({ tools: { [id]: value } });

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'left', 'right']}>
      <View className="flex-row items-center gap-2 px-3 py-2 border-b border-border">
        <Pressable
          onPress={goBack}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Back"
          className="h-9 w-9 items-center justify-center rounded-full active:bg-muted">
          <Icon as={ArrowLeft} size={18} className="text-foreground" />
        </Pressable>
        <View className="flex-1">
          <Text className="font-bold text-base" numberOfLines={1}>
            AI Tools & MCP
          </Text>
          <Text variant="muted" className="text-[11px]" numberOfLines={1}>
            Let AI apps add expenses for you
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerClassName="p-4 pb-16 gap-4 max-w-xl mx-auto w-full"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        {!mcp ? (
          <View className="py-16 items-center gap-3">
            {isLoading ? (
              <ActivityIndicator />
            ) : (
              <>
                <Text className="text-sm text-center">
                  {getErrorMessage(error, 'Check that supabase/ai_user_keys_and_tools.sql has been run.')}
                </Text>
                <Button size="sm" variant="outline" onPress={() => refetch()}>
                  <Text className="text-xs">Try again</Text>
                </Button>
              </>
            )}
          </View>
        ) : (
          <>
        {mcp.pending.length > 0 && (
          <View>
            <SectionTitle
              title={`Waiting for you (${mcp.pending.length})`}
              subtitle="Nothing here is in your ledger until you save it."
            />
            {mcp.pending.map((action) => (
              <AiActionCard key={action.id} action={action} />
            ))}
          </View>
        )}

        {/* Status */}
        <Card className="border-border">
          <CardContent className="py-4 gap-3">
            <View className="flex-row items-center gap-3">
              <View className="h-11 w-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${GREEN}1a` }}>
                <Icon as={Plug} size={20} color={GREEN} />
              </View>
              <View className="flex-1">
                <Text className="font-bold text-sm">
                  {mcp.tokens.some((token) => !token.expired) ? 'Ready for your AI apps' : 'No app connected yet'}
                </Text>
                <Text variant="muted" className="text-xs mt-0.5">
                  Connect Claude or another MCP app, then just say &quot;spent 250 on lunch&quot; there.
                </Text>
              </View>
            </View>
            <View className="flex-row gap-2">
              <View className="flex-1 rounded-xl bg-muted/60 border border-border/60 p-2.5">
                <Text variant="muted" className="text-[10px] font-semibold uppercase">
                  Tools on
                </Text>
                <Text className="text-base font-bold">
                  {Object.values(mcp.tools).filter(Boolean).length} of {READ_TOOLS.length + WRITE_TOOLS.length}
                </Text>
              </View>
              <View className="flex-1 rounded-xl bg-muted/60 border border-border/60 p-2.5">
                <Text variant="muted" className="text-[10px] font-semibold uppercase">
                  Connected apps
                </Text>
                <Text className="text-base font-bold">{mcp.tokens.filter((token) => !token.expired).length}</Text>
              </View>
            </View>
          </CardContent>
        </Card>

        {/* Server URL */}
        <Card className="border-border">
          <CardHeader className="pb-2">
            <View className="flex-row items-center gap-2">
              <Icon as={Link2} size={16} className="text-foreground" />
              <CardTitle className="text-sm font-bold">Server URL</CardTitle>
            </View>
          </CardHeader>
          <CardContent className="gap-2 pt-0">
            <CopyBox text={url} label="server URL" />
          </CardContent>
        </Card>

        {/* Access tokens */}
        <SectionTitle
          title="Access tokens"
          subtitle="Each app gets its own token, valid for 90 days. Remove it to disconnect the app."
        />
        <ConnectedApps tokens={mcp.tokens} />

        {/* Connect steps */}
        <SectionTitle title="Connect an app" subtitle="Pick the app you use." />
        <Card className="border-border">
          <CardContent className="py-1">
            {CLIENTS.map((client, index) => {
              const open = openClient === client.id;
              return (
                <View key={client.id} className={index > 0 ? 'border-t border-border/60' : ''}>
                  <Pressable
                    onPress={() => setOpenClient(open ? null : client.id)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    className="flex-row items-center justify-between py-3.5">
                    <Text className="text-sm font-semibold">{client.name}</Text>
                    <Icon as={open ? ChevronUp : ChevronDown} size={16} className="text-muted-foreground" />
                  </Pressable>
                  {open && (
                    <View className="pb-3.5 gap-2">
                      {client.steps.map((step, stepIndex) => (
                        <View key={step} className="flex-row items-start gap-2.5">
                          <View className="h-5 w-5 rounded-full items-center justify-center" style={{ backgroundColor: `${GREEN}1f` }}>
                            <Text className="text-[10px] font-bold" style={{ color: GREEN }}>
                              {stepIndex + 1}
                            </Text>
                          </View>
                          <Text className="text-xs text-foreground flex-1 pt-0.5">{step}</Text>
                        </View>
                      ))}
                      {client.command && (
                        <CopyBox
                          text={`claude mcp add --transport http expense-tracker ${url} --header "Authorization: Bearer YOUR_TOKEN"`}
                          label="command"
                        />
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </CardContent>
        </Card>

        {/* Tools */}
        <SectionTitle title="What the AI can do" subtitle="Turn off anything you don't want connected apps to use." />
        <Card className="border-border">
          <CardContent className="py-1">
            <Text variant="muted" className="text-[10px] font-bold uppercase tracking-wider pt-3">
              Read only
            </Text>
            {READ_TOOLS.map((tool) => (
              <ToolRow key={tool.id} tool={tool} enabled={mcp.tools[tool.id]} onChange={toggle(tool.id)} />
            ))}
            <View className="border-t border-border/60 mt-1" />
            <Text variant="muted" className="text-[10px] font-bold uppercase tracking-wider pt-3">
              Can change your data
            </Text>
            {WRITE_TOOLS.map((tool) => (
              <ToolRow key={tool.id} tool={tool} enabled={mcp.tools[tool.id]} onChange={toggle(tool.id)} />
            ))}
          </CardContent>
        </Card>

        {/* Safety */}
        <SectionTitle title="Safety" />
        <Card className="border-border">
          <CardContent className="py-3 gap-4">
            <View className="flex-row items-center gap-3">
              <View className="h-9 w-9 rounded-xl bg-muted items-center justify-center">
                <Icon as={ShieldCheck} size={16} className="text-foreground" />
              </View>
              <View className="flex-1">
                <Text className="text-sm font-semibold">Ask me before saving</Text>
                <Text variant="muted" className="text-[11px] mt-0.5">
                  Entries from connected apps wait on this screen until you save them. The in-app assistant always asks.
                </Text>
              </View>
              <Switch
                value={mcp.require_confirmation}
                onValueChange={(value) => {
                  if (value) {
                    void save({ require_confirmation: true });
                    return;
                  }
                  confirmAction({
                    title: 'Let AI save without asking?',
                    message: 'Connected apps will add entries straight to your ledger, up to the daily limit. You can turn this back on anytime.',
                    confirmText: 'Turn off',
                    destructive: true,
                    onConfirm: () => save({ require_confirmation: false }),
                  });
                }}
                accessibilityLabel="Ask me before saving"
                trackColor={{ true: GREEN, false: '#94a3b8' }}
                thumbColor="#ffffff"
              />
            </View>

            <View className="gap-2">
              <Text className="text-sm font-semibold">Daily limit for AI entries</Text>
              <Text variant="muted" className="text-[11px]">
                The most money connected apps can record in one day without asking. Anything above waits for you here.{' '}
                {mcp.auto_saved_today > 0 ? `Used today: ${formatBDT(mcp.auto_saved_today)}.` : ''}
              </Text>
              <View className="flex-row flex-wrap gap-2 mt-1">
                {LIMITS.map((limit) => {
                  const selected = mcp.daily_limit === limit.value;
                  return (
                    <Pressable
                      key={String(limit.value)}
                      onPress={() => save({ daily_limit: limit.value })}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      className={`px-3.5 py-2 rounded-full border ${selected ? '' : 'border-border bg-card'}`}
                      style={selected ? { backgroundColor: GREEN, borderColor: GREEN } : undefined}>
                      <Text className={`text-xs font-semibold ${selected ? 'text-white' : 'text-foreground'}`}>
                        {limit.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </CardContent>
        </Card>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
