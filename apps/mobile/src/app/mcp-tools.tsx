import { router } from 'expo-router';
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Link2,
  ListChecks,
  LucideIcon,
  Plug,
  Search,
  ShieldCheck,
  Tag,
  Users,
  Wallet,
} from 'lucide-react-native';
import * as React from 'react';
import { Platform, Pressable, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { confirmAction } from '@/lib/dialogs';
import { formatBDT } from '@/lib/format-currency';
import { useAppDispatch, useAppSelector } from '@/store';
import {
  AiDailyLimit,
  McpToolId,
  resetMcpPreferences,
  setMcpDailyLimit,
  setMcpRequireConfirmation,
  setMcpTool,
} from '@/store/slices/ai-assistant-slice';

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
  { id: 'get_summary', name: 'Spending summary', description: 'Totals by month and category', icon: BarChart3, writes: false },
  { id: 'search_transactions', name: 'Search transactions', description: 'Find past entries by title, date or amount', icon: Search, writes: false },
];

const WRITE_TOOLS: ToolInfo[] = [
  { id: 'add_expense', name: 'Add expenses', description: 'Create a new expense in one of your accounts', icon: ListChecks, writes: true },
  { id: 'add_income', name: 'Add income', description: 'Record salary, payments and other income', icon: ListChecks, writes: true },
  { id: 'transfer_money', name: 'Transfer between accounts', description: 'Move money, e.g. Bank to bKash', icon: ArrowLeftRight, writes: true },
  { id: 'record_lend_borrow', name: 'Lend & borrow', description: 'Record money you lend or borrow', icon: Users, writes: true },
];

const CLIENTS = [
  {
    id: 'claude',
    name: 'Claude',
    steps: ['Open Settings → Connectors', 'Choose "Add custom connector"', 'Paste the server URL and sign in with your account'],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    steps: ['Open Settings → Connectors', 'Add a new MCP connector', 'Paste the server URL and approve access'],
  },
  {
    id: 'other',
    name: 'Other MCP apps',
    steps: ['Add a remote MCP server (HTTP)', 'Use the server URL below', 'Sign in when the app asks for access'],
  },
];

const LIMITS: { value: AiDailyLimit; label: string }[] = [
  { value: 5000, label: formatBDT(5000, { decimals: 0 }) },
  { value: 20000, label: formatBDT(20000, { decimals: 0 }) },
  { value: 50000, label: formatBDT(50000, { decimals: 0 }) },
  { value: 'none', label: 'No limit' },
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

export default function McpToolsScreen() {
  const dispatch = useAppDispatch();
  const mcp = useAppSelector((state) => state.aiAssistant.mcp);
  const [openClient, setOpenClient] = React.useState<string | null>('claude');
  const enabledCount = Object.values(mcp.tools).filter(Boolean).length;
  const url = serverUrl();

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/ai-chat'));

  const toggle = (id: McpToolId) => (value: boolean) => dispatch(setMcpTool({ id, enabled: value }));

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
        <View className="px-2 py-1 rounded-full bg-amber-500/15">
          <Text className="text-[10px] font-bold text-amber-700 dark:text-amber-400">PREVIEW</Text>
        </View>
      </View>

      <ScrollView contentContainerClassName="p-4 pb-16 gap-4 max-w-xl mx-auto w-full" showsVerticalScrollIndicator={false}>
        {/* Status */}
        <Card className="border-border">
          <CardContent className="py-4 gap-3">
            <View className="flex-row items-center gap-3">
              <View className="h-11 w-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${GREEN}1a` }}>
                <Icon as={Plug} size={20} color={GREEN} />
              </View>
              <View className="flex-1">
                <Text className="font-bold text-sm">Not connected yet</Text>
                <Text variant="muted" className="text-xs mt-0.5">
                  Connect Claude, ChatGPT or another MCP app, then just say &quot;spent 250 on lunch&quot; there.
                </Text>
              </View>
            </View>
            <View className="flex-row gap-2">
              <View className="flex-1 rounded-xl bg-muted/60 border border-border/60 p-2.5">
                <Text variant="muted" className="text-[10px] font-semibold uppercase">
                  Tools on
                </Text>
                <Text className="text-base font-bold">
                  {enabledCount} of {READ_TOOLS.length + WRITE_TOOLS.length}
                </Text>
              </View>
              <View className="flex-1 rounded-xl bg-muted/60 border border-border/60 p-2.5">
                <Text variant="muted" className="text-[10px] font-semibold uppercase">
                  Connected apps
                </Text>
                <Text className="text-base font-bold">0</Text>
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
            <View className="rounded-xl border border-dashed border-border bg-muted/40 px-3 py-2.5">
              <Text className="text-xs text-foreground" selectable style={{ fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) }}>
                {url}
              </Text>
            </View>
            <Text variant="muted" className="text-[11px]">
              {Platform.OS === 'web' ? 'Select the URL to copy it.' : 'Long-press the URL to copy it.'} It starts working when AI tools go live.
            </Text>
          </CardContent>
        </Card>

        {/* Connect steps */}
        <SectionTitle title="Connect an app" subtitle="Pick the app you use. You sign in once; no passwords are shared." />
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
                      <View className="mt-1 self-start rounded-lg bg-muted px-3 py-2">
                        <Text variant="muted" className="text-[11px] font-semibold">
                          Available when AI tools launch
                        </Text>
                      </View>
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
                  The AI shows a summary and waits for your OK before it records anything.
                </Text>
              </View>
              <Switch
                value={mcp.requireConfirmation}
                onValueChange={(value) => {
                  if (value) {
                    dispatch(setMcpRequireConfirmation(true));
                    return;
                  }
                  confirmAction({
                    title: 'Let AI save without asking?',
                    message: 'Connected apps could record entries without showing you a summary first. You can turn this back on anytime.',
                    confirmText: 'Turn off',
                    destructive: true,
                    onConfirm: () => {
                      dispatch(setMcpRequireConfirmation(false));
                    },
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
                The most money AI apps can record in one day. Bigger amounts need you to open the app.
              </Text>
              <View className="flex-row flex-wrap gap-2 mt-1">
                {LIMITS.map((limit) => {
                  const selected = mcp.dailyLimit === limit.value;
                  return (
                    <Pressable
                      key={String(limit.value)}
                      onPress={() => dispatch(setMcpDailyLimit(limit.value))}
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

        {/* Connected apps */}
        <SectionTitle title="Connected apps" />
        <View className="items-center rounded-2xl border border-dashed border-border bg-card py-8 px-6 gap-2">
          <Icon as={Plug} size={22} className="text-muted-foreground" />
          <Text className="text-sm font-semibold">No apps connected</Text>
          <Text variant="muted" className="text-xs text-center">
            Apps you connect appear here, and you can disconnect them anytime.
          </Text>
        </View>

        <View className="flex-row items-start gap-2 px-1">
          <Icon as={BookOpen} size={13} className="text-muted-foreground mt-0.5" />
          <Text variant="muted" className="text-[11px] flex-1">
            These choices are kept on this device for now and will sync to your account when AI tools launch.
          </Text>
        </View>

        <Pressable
          onPress={() =>
            confirmAction({
              title: 'Reset AI tool settings?',
              message: 'Tools, the confirmation setting and the daily limit go back to their defaults.',
              confirmText: 'Reset',
              onConfirm: () => {
                dispatch(resetMcpPreferences());
              },
            })
          }
          className="self-center px-3 py-2">
          <Text className="text-xs font-semibold text-muted-foreground">Reset to defaults</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
