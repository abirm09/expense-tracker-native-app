// One chat turn with tools, for every provider. The model may call tools
// several times before it answers. Within a turn each provider's own output is
// sent back unchanged: Claude's thinking blocks, OpenAI's encrypted reasoning
// and Gemini's thought signatures are rejected when they are altered.

import type { AiProvider } from './providers.ts';

export interface ToolSpec {
  name: string;
  description: string;
  /** Plain JSON Schema (type, properties, required, enum, description only), which all providers accept. */
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatRequest {
  system: string;
  history: ChatTurn[];
  tools: ToolSpec[];
  /** Runs a tool and returns a JSON-serialisable result. */
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** The message is safe to show to the user. */
export class AiUnavailableError extends Error {}

const MAX_OUTPUT_TOKENS = 16_000;
const MAX_ROUNDS = 8;
/** Supabase ends a request after 150 seconds; stop early enough to answer. */
const TURN_TIMEOUT_MS = 120_000;

type Json = Record<string, unknown>;

interface ToolCall {
  id: string;
  name: string;
  /** Null when the model produced arguments that are not a JSON object. */
  args: Json | null;
}

interface Reply extends Usage {
  text: string;
  calls: ToolCall[];
  stopped: 'done' | 'length' | 'refused';
}

interface Adapter {
  request(): { url: string; headers: Record<string, string>; body: Json };
  /** Reads a response and appends the model's turn to the conversation. */
  read(body: Json): Reply;
  addResults(results: { call: ToolCall; result: unknown; failed: boolean }[]): void;
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const list = (value: unknown) => (Array.isArray(value) ? (value as Json[]) : []);
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parseArgs(value: unknown): Json | null {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value || '{}') : (value ?? {});
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function anthropic(model: string, key: string, input: ChatRequest): Adapter {
  const messages: Json[] = input.history.map((turn) => ({ role: turn.role, content: turn.text }));
  const tools = input.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
  return {
    request: () => ({
      url: 'https://api.anthropic.com/v1/messages',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: {
        model,
        max_tokens: MAX_OUTPUT_TOKENS,
        cache_control: { type: 'ephemeral' },
        system: input.system,
        tools,
        messages,
      },
    }),
    read(body) {
      const content = list(body.content);
      messages.push({ role: 'assistant', content });
      const usage = (body.usage ?? {}) as Json;
      return {
        text: content.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join(''),
        calls:
          body.stop_reason === 'tool_use'
            ? content
                .filter((b) => b.type === 'tool_use')
                .map((b) => ({ id: String(b.id), name: String(b.name), args: parseArgs(b.input) }))
            : [],
        stopped:
          body.stop_reason === 'refusal' ? 'refused' : body.stop_reason === 'max_tokens' ? 'length' : 'done',
        inputTokens:
          num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens),
        outputTokens: num(usage.output_tokens),
      };
    },
    addResults(results) {
      messages.push({
        role: 'user',
        content: results.map(({ call, result, failed }) => ({
          type: 'tool_result',
          tool_use_id: call.id,
          content: JSON.stringify(result),
          is_error: failed,
        })),
      });
    },
  };
}

// The Responses API: newer OpenAI models do not call tools in Chat Completions.
function openai(model: string, key: string, input: ChatRequest): Adapter {
  const items: Json[] = input.history.map((turn) => ({ role: turn.role, content: turn.text }));
  const tools = input.tools.map((tool) => ({ type: 'function', strict: false, ...tool }));
  return {
    request: () => ({
      url: 'https://api.openai.com/v1/responses',
      headers: { authorization: `Bearer ${key}` },
      body: {
        model,
        instructions: input.system,
        input: items,
        tools,
        max_output_tokens: MAX_OUTPUT_TOKENS,
        // Financial details: do not keep a copy at the provider.
        store: false,
      },
    }),
    read(body) {
      const output = list(body.output);
      items.push(...output);
      const parts = output.filter((item) => item.type === 'message').flatMap((item) => list(item.content));
      const usage = (body.usage ?? {}) as Json;
      const incomplete = body.status === 'incomplete';
      const reason = isObject(body.incomplete_details) ? body.incomplete_details.reason : null;
      return {
        text: parts.filter((p) => p.type === 'output_text').map((p) => String(p.text ?? '')).join(''),
        calls: incomplete
          ? []
          : output
              .filter((item) => item.type === 'function_call')
              .map((item) => ({
                id: String(item.call_id),
                name: String(item.name),
                args: parseArgs(item.arguments),
              })),
        stopped:
          parts.some((p) => p.type === 'refusal') || reason === 'content_filter'
            ? 'refused'
            : incomplete
              ? 'length'
              : 'done',
        inputTokens: num(usage.input_tokens),
        outputTokens: num(usage.output_tokens),
      };
    },
    addResults(results) {
      items.push(
        ...results.map(({ call, result }) => ({
          type: 'function_call_output',
          call_id: call.id,
          output: JSON.stringify(result),
        })),
      );
    },
  };
}

function gemini(model: string, key: string, input: ChatRequest): Adapter {
  const contents: Json[] = input.history.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.text }],
  }));
  return {
    request: () => ({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'x-goog-api-key': key },
      body: {
        systemInstruction: { parts: [{ text: input.system }] },
        contents,
        tools: [{ functionDeclarations: input.tools }],
        generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
      },
    }),
    read(body) {
      const candidate = list(body.candidates)[0] ?? {};
      const content = isObject(candidate.content) ? candidate.content : { role: 'model', parts: [] };
      contents.push(content);
      const parts = list(content.parts);
      const usage = (body.usageMetadata ?? {}) as Json;
      const finish = candidate.finishReason;
      return {
        text: parts.filter((p) => !p.thought).map((p) => String(p.text ?? '')).join(''),
        calls:
          finish === 'MAX_TOKENS'
            ? []
            : parts
                .filter((p) => isObject(p.functionCall))
                .map((p) => {
                  const call = p.functionCall as Json;
                  return { id: String(call.id ?? ''), name: String(call.name), args: parseArgs(call.args) };
                }),
        stopped:
          finish === 'MAX_TOKENS'
            ? 'length'
            : finish === undefined || finish === 'SAFETY' || finish === 'PROHIBITED_CONTENT'
              ? 'refused'
              : 'done',
        inputTokens: num(usage.promptTokenCount),
        outputTokens: num(usage.candidatesTokenCount) + num(usage.thoughtsTokenCount),
      };
    },
    addResults(results) {
      contents.push({
        role: 'user',
        parts: results.map(({ call, result, failed }) => ({
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response: failed ? { error: result } : { result },
          },
        })),
      });
    },
  };
}

const ADAPTERS = { ANTHROPIC: anthropic, OPENAI: openai, GEMINI: gemini };

/** What went wrong in words the key's owner can act on. The provider's own text is never passed on. */
async function describeFailure(response: Response): Promise<string> {
  const detail = (await response.text().catch(() => '')).slice(0, 4_000);
  if (/credit balance|insufficient_quota|billing/i.test(detail)) {
    return 'The AI provider account has no credit left. Add credit with the provider or use another key.';
  }
  if (response.status === 401 || response.status === 403 || /api[ _]key/i.test(detail)) {
    return 'The AI provider rejected the API key. Check it in AI Settings.';
  }
  if (response.status === 404) return 'This AI model is not available for the API key. Choose another in AI Settings.';
  if (response.status === 429) return 'The AI provider is limiting requests right now. Please try again shortly.';
  if (response.status >= 500) return 'The AI provider has a problem right now. Please try again shortly.';
  return 'The AI provider could not handle the request. Try another model in AI Settings.';
}

/**
 * Runs one turn and returns the answer. `usage` is updated after every call, so
 * the tokens spent are known even when a later call fails.
 */
export async function runChat(
  provider: AiProvider,
  model: string,
  key: string,
  input: ChatRequest,
  usage: Usage,
): Promise<string> {
  const adapter = ADAPTERS[provider](model, key, input);
  const signal = AbortSignal.timeout(TURN_TIMEOUT_MS);

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const { url, headers, body } = adapter.request();
    let response: Response;
    let answer: Json;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      });
      if (!response.ok) {
        console.error('AI provider error', provider, response.status);
        throw new AiUnavailableError(await describeFailure(response));
      }
      answer = (await response.json()) as Json;
    } catch (error) {
      if (error instanceof AiUnavailableError) throw error;
      throw new AiUnavailableError('The AI service did not respond in time. Please try again.');
    }

    const reply = adapter.read(answer);
    usage.inputTokens += reply.inputTokens;
    usage.outputTokens += reply.outputTokens;

    if (reply.stopped === 'refused') {
      throw new AiUnavailableError('The AI model declined to answer this. Try wording it differently.');
    }
    if (reply.calls.length === 0) {
      if (reply.text.trim()) return reply.text.trim();
      throw new AiUnavailableError('The AI service returned an empty answer. Please try again.');
    }

    const results = [];
    for (const call of reply.calls) {
      const result = call.args
        ? await input.runTool(call.name, call.args)
        : { ok: false, error: 'The arguments were not a valid JSON object' };
      results.push({ call, result, failed: isObject(result) && result.ok === false });
    }
    adapter.addResults(results);
  }
  throw new AiUnavailableError('This took too many steps. Try asking for one thing at a time.');
}
