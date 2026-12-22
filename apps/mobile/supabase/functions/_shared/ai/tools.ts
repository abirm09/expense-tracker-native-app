// The assistant's tools, shared by the in-app chat and the MCP server. The work
// and every rule (ownership, approval, daily limit) is in the database:
// ai_service_call_tool in supabase/ai_user_keys_and_tools.sql.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { ToolSpec } from './chat.ts';

export interface LedgerTool extends ToolSpec {
  title: string;
  writes: boolean;
}

const text = (description: string) => ({ type: 'string', description });
const amount = { type: 'number', description: 'Amount in BDT, greater than zero' };
const date = text('Date as YYYY-MM-DD. Leave out for today.');
const notes = text('Optional note');
const account = text('Account name or ID. Leave out to use the default account.');
const from = text('First day, YYYY-MM-DD');
const to = text('Last day, YYYY-MM-DD');

const entry = (kind: string) => ({
  type: 'object' as const,
  properties: {
    amount,
    title: text('Short title, e.g. "Lunch"'),
    category: text(`Name or ID of one of the user's ${kind} categories. Pick the closest match.`),
    account,
    date,
    notes,
  },
  required: ['amount', 'title'],
});

export const LEDGER_TOOLS: LedgerTool[] = [
  {
    name: 'list_accounts',
    title: 'See accounts',
    description: "The user's accounts (cash, bank, mobile wallets) with current balances.",
    parameters: { type: 'object', properties: {} },
    writes: false,
  },
  {
    name: 'list_categories',
    title: 'See categories',
    description: "The user's expense and income categories, with monthly limits where set.",
    parameters: {
      type: 'object',
      properties: { type: { type: 'string', enum: ['expense', 'income'], description: 'Only this type' } },
    },
    writes: false,
  },
  {
    name: 'list_contacts',
    title: 'See lending contacts',
    description: 'People the user lends to or borrows from, and how much is still owed each way.',
    parameters: { type: 'object', properties: {} },
    writes: false,
  },
  {
    name: 'get_summary',
    title: 'Spending summary',
    description:
      'Income and spending totals for a period, by category and by month. Without dates it covers the current month. Transfers and lending are not counted.',
    parameters: {
      type: 'object',
      properties: { start_date: from, end_date: to, account: text('Only this account (name or ID)') },
    },
    writes: false,
  },
  {
    name: 'search_transactions',
    title: 'Search transactions',
    description: 'Finds past entries, newest first. Every filter is optional.',
    parameters: {
      type: 'object',
      properties: {
        query: text('Text in the title, note or category'),
        type: { type: 'string', enum: ['expense', 'income', 'transfer'], description: 'Only this type' },
        category: text('Category name or ID'),
        account: text('Account name or ID'),
        start_date: from,
        end_date: to,
        min_amount: { type: 'number', description: 'Smallest amount' },
        max_amount: { type: 'number', description: 'Largest amount' },
        limit: { type: 'integer', description: 'How many to return, 1 to 50. Default 20.' },
      },
    },
    writes: false,
  },
  {
    name: 'add_expense',
    title: 'Add an expense',
    description: 'Records money the user spent.',
    parameters: entry('expense'),
    writes: true,
  },
  {
    name: 'add_income',
    title: 'Add income',
    description: 'Records money the user received, such as salary or a payment.',
    parameters: entry('income'),
    writes: true,
  },
  {
    name: 'transfer_money',
    title: 'Transfer between accounts',
    description: "Records a move of money between two of the user's own accounts. No real money is sent.",
    parameters: {
      type: 'object',
      properties: {
        amount,
        from_account: text('Account the money leaves (name or ID)'),
        to_account: text('Account the money goes to (name or ID)'),
        date,
        notes,
      },
      required: ['amount', 'from_account', 'to_account'],
    },
    writes: true,
  },
  {
    name: 'record_lend_borrow',
    title: 'Lend and borrow',
    description: 'Records money lent to, borrowed from or repaid by an existing contact.',
    parameters: {
      type: 'object',
      properties: {
        contact: text('Contact name, phone or ID'),
        direction: {
          type: 'string',
          enum: ['lent', 'borrowed', 'they_repaid', 'i_repaid'],
          description:
            'lent: the user gave money. borrowed: the user got money. they_repaid: the contact paid back. i_repaid: the user paid back.',
        },
        amount,
        account,
        date,
        notes,
      },
      required: ['contact', 'direction', 'amount'],
    },
    writes: true,
  },
];

/** Chat only: lets the assistant replace a draft that the user corrects. */
export const DISCARD_DRAFT_TOOL: ToolSpec = {
  name: 'discard_draft',
  description: 'Discards a pending draft from this chat, for example when a corrected one replaces it.',
  parameters: { type: 'object', properties: { draft_id: text('ID of the draft') }, required: ['draft_id'] },
};

export interface ToolOutcome {
  ok: boolean;
  data?: unknown;
  error?: string;
  /** The draft or saved entry this call created or changed. */
  action?: { id: string } & Record<string, unknown>;
}

export async function callLedgerTool(
  service: SupabaseClient,
  call: {
    userId: string;
    name: string;
    args: Record<string, unknown>;
    source: 'chat' | 'mcp';
    clientName?: string;
  },
): Promise<ToolOutcome> {
  const { data, error } = await service.rpc('ai_service_call_tool', {
    p_user: call.userId,
    p_tool: call.name,
    p_args: call.args,
    p_source: call.source,
    p_client_name: call.clientName ?? null,
  });
  if (error || !data) {
    console.error('Tool failed', call.name, error?.code);
    return { ok: false, error: 'The tool could not run. Nothing was saved.' };
  }
  return data as ToolOutcome;
}
