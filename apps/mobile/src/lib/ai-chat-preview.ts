/**
 * Offline stand-in for the AI assistant while the backend is not built yet.
 *
 * It understands a few common phrasings ("spent 250 on lunch from bKash",
 * "got 50k salary") well enough to show what the real assistant will propose.
 * It never saves anything. Replace `buildPreviewReply` with the Edge Function
 * call when the assistant goes live.
 */
import { getLocalDateString } from '@/lib/date-utils';
import type { ChatLink, TransactionDraft } from '@/store/slices/ai-assistant-slice';

interface NamedRow {
  name: string;
  type?: string | null;
  is_default?: boolean | null;
}

export interface PreviewContext {
  expenseCategories: NamedRow[];
  incomeCategories: NamedRow[];
  accounts: NamedRow[];
}

export interface PreviewReply {
  text: string;
  draft?: Omit<TransactionDraft, 'status'>;
  links?: ChatLink[];
}

const INCOME_WORDS =
  /\b(salary|income|received|receive|earned|earn|got paid|bonus|refund|commission|dividend|profit|sold|freelance)\b/i;
const EXPENSE_WORDS =
  /\b(spent|spend|paid|pay|bought|buy|purchase|purchased|cost|bill|expense|ordered|recharge)\b/i;
const DEBT_WORDS = /\b(lent|lend|borrow|borrowed|loan|owe|owes|repaid|repay)\b/i;
const QUESTION_WORDS = /\b(how much|total|summary|report|balance|this month|last month|spent on what)\b|\?$/i;
const TRANSFER_WORDS = /\b(transfer|transferred|move|moved|send|sent)\b.*\b(to|into)\b/i;

/** Keyword hints for common category names (matched against the user's own categories). */
const CATEGORY_HINTS: { pattern: RegExp; names: string[] }[] = [
  { pattern: /\b(lunch|dinner|breakfast|food|restaurant|coffee|tea|snack|pizza|burger|biryani)\b/i, names: ['food', 'dining'] },
  { pattern: /\b(grocery|groceries|vegetable|rice|fish|meat|bazar|market)\b/i, names: ['grocer'] },
  { pattern: /\b(uber|pathao|bus|rickshaw|cng|taxi|fuel|petrol|train|transport|fare)\b/i, names: ['transport'] },
  { pattern: /\b(rent|electricity|gas|water|internet|wifi|utility|utilities)\b/i, names: ['housing', 'utilit'] },
  { pattern: /\b(movie|netflix|game|cinema|concert|entertainment)\b/i, names: ['entertain'] },
  { pattern: /\b(doctor|medicine|pharmacy|hospital|gym|health)\b/i, names: ['health'] },
  { pattern: /\b(shirt|shoes|clothes|shopping|daraz|amazon)\b/i, names: ['shopping'] },
  { pattern: /\b(salary|payroll)\b/i, names: ['salary'] },
  { pattern: /\b(freelance|client|upwork|fiverr|contract)\b/i, names: ['freelance'] },
  { pattern: /\b(bonus|gift)\b/i, names: ['gift', 'bonus'] },
  { pattern: /\b(rent received|tenant)\b/i, names: ['rental'] },
];

function parseAmount(text: string): number | null {
  const match = text
    .replace(/,/g, '')
    .match(/(?:৳|tk\.?|taka|bdt)?\s*(\d+(?:\.\d{1,2})?)\s*(k|thousand|lakh|lac)?\b/i);
  if (!match) return null;
  let value = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  if (unit === 'k' || unit === 'thousand') value *= 1_000;
  if (unit === 'lakh' || unit === 'lac') value *= 100_000;
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

function findByName(rows: NamedRow[], text: string): NamedRow | undefined {
  const lower = text.toLowerCase();
  return rows.find((row) => {
    const name = row.name.toLowerCase();
    return lower.includes(name) || name.split(/\s+/).some((word) => word.length > 3 && lower.includes(word));
  });
}

function pickCategory(rows: NamedRow[], text: string): NamedRow | undefined {
  const direct = findByName(rows, text);
  if (direct) return direct;
  for (const hint of CATEGORY_HINTS) {
    if (!hint.pattern.test(text)) continue;
    const match = rows.find((row) => hint.names.some((name) => row.name.toLowerCase().includes(name)));
    if (match) return match;
  }
  return undefined;
}

function pickAccount(rows: NamedRow[], text: string): NamedRow | undefined {
  const lower = text.toLowerCase();
  const direct = findByName(rows, text);
  if (direct) return direct;
  const byType = (type: string) => rows.find((row) => row.type === type);
  if (/\b(bkash|nagad|rocket|upay|wallet)\b/.test(lower)) return byType('mobile_wallet');
  if (/\b(bank|card|debit card|credit card)\b/.test(lower)) return byType('bank');
  if (/\b(cash|hand)\b/.test(lower)) return byType('cash');
  return rows.find((row) => row.is_default) ?? rows[0];
}

function pickTitle(text: string, fallback: string): string {
  const match = text.match(/\b(?:on|for)\s+(.+?)(?:\s+(?:from|with|via|using|by|in|at|today|yesterday)\b|[.!,]|$)/i);
  const raw = match?.[1]?.replace(/(?:৳|tk\.?|taka|bdt)?\s*\d[\d,.]*\s*(k)?/gi, '').trim();
  const title = raw && raw.length > 1 ? raw : fallback;
  return title.charAt(0).toUpperCase() + title.slice(1, 60);
}

function pickDate(text: string): string {
  const date = new Date();
  if (/\byesterday\b/i.test(text)) date.setDate(date.getDate() - 1);
  return getLocalDateString(date);
}

export function buildPreviewReply(input: string, context: PreviewContext): PreviewReply {
  const text = input.trim();

  if (/^(hi|hello|hey|salam|assalamualaikum)\b/i.test(text)) {
    return {
      text: "Hi! Tell me what you spent or earned in plain words, like \"spent 250 on lunch from bKash\", and I'll prepare the entry for you to confirm.",
    };
  }

  if (DEBT_WORDS.test(text)) {
    return {
      text: 'Recording money you lend or borrow from chat is coming soon. For now you can do it on the Receivable & Payable screen.',
      links: [{ label: 'Open Receivable & Payable', href: '/debts' }],
    };
  }

  if (TRANSFER_WORDS.test(text) && !EXPENSE_WORDS.test(text)) {
    return {
      text: 'Moving money between your accounts from chat is coming soon. You can transfer from the Accounts screen meanwhile.',
      links: [{ label: 'Open Accounts', href: '/accounts' }],
    };
  }

  const amount = parseAmount(text);

  if (amount === null) {
    if (QUESTION_WORDS.test(text)) {
      return {
        text: "Soon I'll answer questions about your money, like how much you spent this month. Until then, Reports has your totals and category breakdown.",
        links: [{ label: 'Open Reports', href: '/reports' }],
      };
    }
    return {
      text: 'I need an amount to create an entry. Try something like "spent 1,200 on groceries" or "received 30k freelance payment in bank".',
    };
  }

  const isIncome = INCOME_WORDS.test(text) && !EXPENSE_WORDS.test(text);
  const categories = isIncome ? context.incomeCategories : context.expenseCategories;
  const category = pickCategory(categories, text);
  const account = pickAccount(context.accounts, text);
  const fallbackTitle = category?.name ?? (isIncome ? 'Income' : 'Expense');

  return {
    text: isIncome
      ? "Here's the income I understood. Check the details before saving."
      : "Here's the expense I understood. Check the details before saving.",
    draft: {
      kind: isIncome ? 'income' : 'expense',
      amount,
      title: pickTitle(text, fallbackTitle),
      categoryName: category?.name ?? null,
      accountName: account?.name ?? null,
      date: pickDate(text),
    },
  };
}

export const CHAT_SUGGESTIONS = [
  'Spent 250 on lunch from bKash',
  'Got 50k salary in my bank account',
  'Paid 1,200 for groceries yesterday',
  'How much did I spend this month?',
];
