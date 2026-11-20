/**
 * Shared LLM protocol types used by all harness LLM adapters.
 *
 * @packageDocumentation
 */

/** A run of plain text inside a user message or a system prompt. */
export type TextBlock = {
  type: 'text'
  text: string
  /**
   * Marks the end of a cacheable prefix: the provider may cache everything up to and including
   * this block (the system prompt first, then the messages in order). The Anthropic adapter
   * sends it. The OpenAI adapter sends it for gpt-5.6 and later and for model names it does not
   * know, and leaves it out for models known to be older. The Gemini and Ollama adapters do not
   * send it. A hint, not a guarantee: the provider decides whether a cache entry is written or
   * read (e.g. a minimum prefix length). At most 4 points per request on Anthropic (its
   * `autoCache` option takes one of them) and 3 on OpenAI, on the models that get the field;
   * the adapter throws before `"llm.request"` when there are more. See the adapter's README.
   */
  cachePoint?: true
}

/**
 * An image inside a user message.
 *
 * `data` is raw base64 with no `data:` prefix. `mediaType` is the MIME type
 * (e.g. `'image/png'`); Anthropic, OpenAI and Ollama throw on types they do not accept; Gemini passes any value through.
 */
export type ImageBlock = {
  type: 'image'
  data: string
  mediaType: string
  /**
   * Marks the end of a cacheable prefix: the provider may cache everything up to and including
   * this block (the system prompt first, then the messages in order). The Anthropic adapter
   * sends it. The OpenAI adapter sends it for gpt-5.6 and later and for model names it does not
   * know, and leaves it out for models known to be older. The Gemini and Ollama adapters do not
   * send it. A hint, not a guarantee: the provider decides whether a cache entry is written or
   * read (e.g. a minimum prefix length). At most 4 points per request on Anthropic (its
   * `autoCache` option takes one of them) and 3 on OpenAI, on the models that get the field;
   * the adapter throws before `"llm.request"` when there are more. See the adapter's README.
   */
  cachePoint?: true
}

/** One piece of user-message content. */
export type ContentBlock = TextBlock | ImageBlock

/**
 * A single turn in a conversation.
 *
 * - `user` — input from the human side: a string, or blocks mixing text and images.
 *   An empty block array is allowed by the type but may be rejected by providers; don't send one.
 * - `assistant` — model reply, optionally carrying tool-call requests.
 * - `tool` — result returned to the model after a tool call.
 */
export type Message =
  | { role: 'user'; content: string | ContentBlock[] }
  | { role: 'assistant'; content?: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string }

/**
 * Normalize user-message content to blocks.
 *
 * A string becomes one text block (an empty string stays one empty text block).
 * An array is returned as-is, same reference, with no validation.
 */
export function toBlocks(content: string | ContentBlock[]): ContentBlock[] {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content
}

/**
 * A tool the LLM may invoke during a conversation turn.
 *
 * `inputSchema` must be a valid JSON Schema object describing the tool's
 * input parameters (LLM adapters pass it to the provider as-is).
 */
export interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/**
 * Data a provider needs back on a later call, keyed by provider.
 *
 * Each adapter reads and writes only its own key and ignores the others.
 * The values are opaque: do not read or change them. They must be plain JSON
 * (no `undefined`, no class instances), so they survive a session store and
 * a fork branch unchanged.
 */
export interface ProviderState {
  anthropic?: unknown
  gemini?: unknown
  openai?: unknown
  [provider: string]: unknown
}

/**
 * A single tool-call request emitted by the LLM in an assistant turn.
 *
 * `id` is provider-assigned and must be echoed back in the corresponding
 * `role: 'tool'` message so the model can correlate results.
 */
export interface ToolCall {
  id: string
  name: string
  input: unknown
  /** Provider data that came with this call. Keep it when you copy the call into history. */
  providerState?: ProviderState
}

/**
 * Normalized response returned by every {@link LLM} adapter.
 *
 * `text` may be empty when `stopReason` is `'tool_use'` or `'refusal'`.
 * `toolCalls` is empty when `stopReason` is `'end'`, `'max_tokens'` or `'refusal'`.
 * `usage` is always present — all adapters must populate it.
 */
export interface LLMResponse {
  text: string
  /**
   * The model's reasoning as readable text, apart from `text`. It is often a summary, not the
   * full reasoning. Absent when the provider returns none, or the model did not reason. Which
   * providers return it, and how to turn it on, is in each adapter's README.
   */
  reasoning?: string
  toolCalls: ToolCall[]
  /**
   * Why the model stopped, mapped from the provider's own value:
   *
   * - `'end'`: the answer is done. Also used for any provider value that has no closer match;
   *   check `providerStopReason` to tell those apart.
   * - `'tool_use'`: the model asks for one or more tool calls.
   * - `'max_tokens'`: the answer was cut off by a token limit.
   * - `'refusal'`: the model declined to answer, or the provider blocked the answer
   *   (a safety or content filter). `text` may be empty or partial.
   */
  stopReason: 'end' | 'tool_use' | 'max_tokens' | 'refusal'
  /**
   * The provider's raw stop value, unchanged (for example `'end_turn'`, `'content_filter'`,
   * `'SAFETY'`). Absent when the provider did not send one. Use it when `stopReason` is too
   * coarse, such as an Anthropic `'pause_turn'` or a Gemini `'MALFORMED_FUNCTION_CALL'`.
   */
  providerStopReason?: string
  usage: {
    /**
     * Total input tokens of this call, cached tokens included. Compare it with
     * `contextWindowSize`. The uncached part, billed at the normal input price, is
     * `inputTokens − (cacheReadTokens ?? 0) − (cacheWriteTokens ?? 0)`.
     */
    inputTokens: number
    /** Number of output tokens generated by this call, reasoning tokens included. */
    outputTokens: number
    /**
     * Output tokens the model spent on reasoning. Part of `outputTokens`, not added to it.
     * Absent when the provider does not report it; `0` is a real count (no reasoning).
     */
    reasoningTokens?: number
    /**
     * Input tokens read from the provider's prompt cache. Part of `inputTokens`, not added to
     * it. Absent when the adapter cannot know; `0` is a real count (no cache hit).
     */
    cacheReadTokens?: number
    /**
     * Input tokens written to the provider's prompt cache. Part of `inputTokens`, not added to
     * it. Absent when the adapter cannot know; `0` is a real count.
     */
    cacheWriteTokens?: number
    /**
     * `cacheWriteTokens` split by cache lifetime (TTL). Each key is the provider's TTL label
     * (for example `'5m'`, `'1h'`, `'30m'`); each value is the input tokens written with that
     * TTL. The values add up to `cacheWriteTokens`, which is then present too. Absent when the
     * adapter cannot tell the split. Which keys an adapter reports is in its README; a reported
     * key with `0` is a real count. Keys are strings because TTL labels differ by provider.
     */
    cacheWriteTokensByTtl?: Record<string, number>
    /**
     * The model's total context window capacity in tokens.
     * Present only when the adapter can determine it.
     * Absent when the adapter cannot determine capacity.
     */
    contextWindowSize?: number
  }
}

/**
 * Payload emitted by LLM adapters as an `"llm.request"` observer event,
 * immediately before the provider call is made.
 *
 * Each `invoke()` call that reaches this event is followed by exactly one of
 * `"llm.response"` ({@link LLMUsageEvent}) or `"llm.error"` ({@link LLMErrorEvent}),
 * carrying the same `callId`. A throw before this event emits nothing.
 *
 * `messages`, `tools` and `system` are opt-in — they may contain sensitive data. When present they
 * are the normalized harness shapes passed to `invoke()`, not the provider-translated
 * payloads. They are passed by reference; observers must not mutate them.
 */
export interface LLMRequestEvent {
  /**
   * Correlation id for this single `invoke()` call, minted per call by the adapter and
   * carried on the `"llm.request"` event and on the matching `"llm.response"` or
   * `"llm.error"` event, so an observer can pair them reliably even when concurrent
   * fork branches interleave.
   */
  callId:       string
  modelId:      string
  providerName: string
  messages?:    Message[]   // opt-in; the messages passed to invoke()
  tools?:       Tool[]      // opt-in; the tools passed to invoke()
  system?:      string | TextBlock[]   // opt-in; the system option passed to invoke()
}

/**
 * Token-usage payload emitted by LLM adapters as an `"llm.response"` observer event,
 * after a successful provider call.
 *
 * `tokens` carries the same numbers as the returned `LLMResponse.usage`: `input` = `inputTokens`,
 * `output` = `outputTokens`, `reasoning` = `reasoningTokens`, `cacheRead` = `cacheReadTokens`,
 * `cacheWrite` = `cacheWriteTokens`, `cacheWriteByTtl` = `cacheWriteTokensByTtl` (each optional one
 * present exactly when the usage field is). Mock
 * adapters report the `usage` of the response they return. `cacheWriteByTtl` may be the same
 * object as in `usage`; observers must not mutate it.
 *
 * `output` is opt-in — it may contain sensitive data; adapters default to omitting it. When
 * present it is the normalized {@link LLMResponse} that `invoke()` returns, passed by reference.
 * `contextWindowSize` mirrors `LLMResponse.usage.contextWindowSize` — present when the
 * adapter can determine it; absent otherwise.
 */
export interface LLMUsageEvent {
  /** Correlation id matching the `"llm.request"` event for the same `invoke()` call (see {@link LLMRequestEvent.callId}). */
  callId:            string
  tokens:            { input: number; output: number; reasoning?: number; cacheRead?: number; cacheWrite?: number; cacheWriteByTtl?: Record<string, number> }
  modelId:           string
  stopReason:        LLMResponse['stopReason']
  providerName:      string
  output?:           LLMResponse   // opt-in; may be sensitive
  contextWindowSize?: number
}

/**
 * Payload emitted by LLM adapters as an `"llm.error"` observer event, when anything throws
 * after `"llm.request"` was emitted and before `"llm.response"` would be (the provider call,
 * response normalization). The adapter then rethrows the same value.
 *
 * When the call's `signal` aborted, `error` is `signal.reason`, unchanged. The caller can tell a
 * cancel from a failure reliably with `signal.aborted` (or `error === signal.reason`). An
 * observer, which does not see the signal, can use `error.name` only for the default reasons:
 * `AbortError` from `controller.abort()` with no argument, `TimeoutError` from
 * `AbortSignal.timeout()`; a custom reason (`controller.abort(new Error('x'))`,
 * `controller.abort('x')`) keeps its own name or has none.
 */
export interface LLMErrorEvent {
  /** Correlation id matching the `"llm.request"` event for the same `invoke()` call (see {@link LLMRequestEvent.callId}). */
  callId:       string
  modelId:      string
  providerName: string
  /** The thrown value, unchanged; any value, including `undefined`. */
  error:        unknown
}

/**
 * Payload emitted on `"tool.call"` before a tool is dispatched.
 *
 * `input` is opt-in — it may contain sensitive data; omit by default.
 */
export interface ToolCallEvent {
  toolName:   string
  toolCallId: string
  input?:     unknown
}

/**
 * Payload emitted on `"tool.result"` after a tool completes or throws.
 *
 * `result` is opt-in — it may contain sensitive data; omit by default.
 * `error` is set whenever the tool threw (the thrown value) and absent on success; it is how
 * consumers tell a failed call from a successful one, so it is not gated.
 */
export interface ToolResultEvent {
  toolName:   string
  toolCallId: string
  durationMs: number
  result?:    unknown
  error?:     unknown
}

/** Options of {@link LLM.invoke}. */
export interface InvokeOptions {
  /** Tools the model may call. */
  tools?: Tool[]
  /**
   * Cancels the call. When the signal aborts, the adapter closes the HTTP request and `invoke()`
   * rejects with `signal.reason` (an `AbortError` `DOMException` for `controller.abort()`, a
   * `TimeoutError` for `AbortSignal.timeout()`), not the provider SDK's own error. If the signal
   * is already aborted when `invoke()` is called, it rejects with no observer event. If it aborts
   * after `"llm.request"`, `"llm.error"` is emitted with `error: signal.reason` first.
   *
   * Aborting frees the caller and closes the connection. It does not guarantee that the provider
   * stops the work or stops billing for it.
   *
   * The harness does not pass the run's signal for you. To let `run.stop()` cut the call, pass it
   * from the step: `ctx.llm.invoke(messages, { signal: ctx.signal })`.
   */
  signal?: AbortSignal
  /**
   * The system prompt for this call. Each adapter sends it in its provider's native system slot.
   * A string, or text blocks (a block may carry `cachePoint`). Not stored in the conversation:
   * pass it on every call.
   */
  system?: string | TextBlock[]
}

/**
 * Core interface every LLM adapter must implement.
 *
 * @example
 * ```ts
 * const response = await llm.invoke(messages, { tools: [myTool], system: 'Be brief.', signal: ctx.signal })
 * ```
 */
export interface LLM {
  /**
   * Send a message list to the LLM and return a normalized response.
   *
   * @param messages - Conversation history, oldest first.
   * @param options - See {@link InvokeOptions}.
   * @param options.tools - Tools the model may call.
   * @param options.signal - Cancels the call; `invoke()` then rejects with `signal.reason`.
   * @param options.system - The system prompt, sent in the provider's native system slot.
   */
  invoke(messages: Message[], options?: InvokeOptions): Promise<LLMResponse>
}

export { runTool, type ToolRunContext, type RunToolOptions } from './run-tool.js'
