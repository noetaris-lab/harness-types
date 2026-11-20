# @noetaris/harness-types

Shared LLM type contract for the [@noetaris/harness](../core) ecosystem.

This package defines the common TypeScript interfaces that all LLM adapter packages implement. The core harness never imports these types — they are an ecosystem convention that lets adapters be structurally interchangeable.

## Overview

`@noetaris/harness-types` is a types package with zero dependencies and two small runtime helpers, `toBlocks()` and `runTool()`. It provides the canonical definitions for messages, tools, and the `LLM` interface — the surface that all adapters (Anthropic, OpenAI, Gemini, etc.) must satisfy.

## Types

| Type | Description |
|------|-------------|
| `Message` | Discriminated union: `{ role: 'user'; content: string \| ContentBlock[] }` \| `{ role: 'assistant'; content?: string; toolCalls?: ToolCall[] }` \| `{ role: 'tool'; toolCallId: string; content: string }` |
| `TextBlock` | `{ type: 'text'; text: string; cachePoint?: true }` — a run of text inside a user message or a system prompt (`cachePoint`: see [Prompt caching](#prompt-caching)) |
| `ImageBlock` | `{ type: 'image'; data: string; mediaType: string; cachePoint?: true }` — an image inside a user message; `data` is raw base64 (see [Image input](#image-input)) |
| `ContentBlock` | `TextBlock \| ImageBlock` |
| `Tool` | `{ name: string; description: string; inputSchema: Record<string, unknown> }` |
| `ToolCall` | `{ id: string; name: string; input: unknown; providerState?: ProviderState }` — keep `providerState` when you copy the call into history |
| `ProviderState` | `{ anthropic?: unknown; gemini?: unknown; openai?: unknown; [provider: string]: unknown }` — data a provider needs back on a later call; each adapter uses only its own key. Values are opaque and plain JSON (no `undefined`, no class instances) |
| `LLMResponse` | `{ text: string; reasoning?: string; toolCalls: ToolCall[]; stopReason: 'end' \| 'tool_use' \| 'max_tokens' \| 'refusal'; providerStopReason?: string; usage: { inputTokens: number; outputTokens: number; reasoningTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number; cacheWriteTokensByTtl?: Record<string, number>; contextWindowSize?: number } }` — `usage` is always present; all adapters must populate it. `inputTokens` is the total, cached tokens included (see [Prompt caching](#prompt-caching)). `'refusal'` means the model declined or the provider blocked the answer. `providerStopReason` is the provider's raw stop value; a value with no closer match maps to `'end'`. `reasoning` is the model's readable reasoning (often a summary), apart from `text`; `reasoningTokens` is the part of `outputTokens` spent on reasoning |
| `LLMRequestEvent` | `"llm.request"` payload: `{ callId: string; modelId: string; providerName: string; messages?: Message[]; tools?: Tool[]; system?: string \| TextBlock[] }` (`messages`/`tools`/`system` opt-in, the harness shapes passed to `invoke()`; `callId` pairs the event with its `"llm.response"` or `"llm.error"`) |
| `LLMUsageEvent` | `"llm.response"` payload: `{ callId: string; tokens: { input: number; output: number; reasoning?: number; cacheRead?: number; cacheWrite?: number; cacheWriteByTtl?: Record<string, number> }; modelId: string; stopReason: LLMResponse['stopReason']; providerName: string; output?: LLMResponse; contextWindowSize?: number }` (`output` opt-in; `tokens` carries the same numbers as `usage`, mock adapters included) |
| `LLMErrorEvent` | `"llm.error"` payload: `{ callId: string; modelId: string; providerName: string; error: unknown }` — emitted when the call throws after `"llm.request"`; `error` is the thrown value, which the adapter rethrows (`signal.reason` for a cancelled call, see [Cancelling a call](#cancelling-a-call)) |
| `ToolCallEvent` | `"tool.call"` payload: `{ toolName: string; toolCallId: string; input?: unknown }` (`input` opt-in) |
| `ToolResultEvent` | `"tool.result"` payload: `{ toolName: string; toolCallId: string; durationMs: number; result?: unknown; error?: unknown }` (`result` opt-in; `error` is set whenever the tool threw) |
| `ToolRunContext` | `{ emit(name, payload?): void; within<T>(type, payload, fn): Promise<T> }` — the part of a step `ctx` that `runTool` needs |
| `RunToolOptions` | `{ captureIO?: boolean }` — options of `runTool` |
| `InvokeOptions` | `{ tools?: Tool[]; signal?: AbortSignal; system?: string \| TextBlock[] }` — options of `invoke()` |
| `LLM` | `{ invoke(messages: Message[], options?: InvokeOptions): Promise<LLMResponse> }` |

The runtime exports are `toBlocks(content: string | ContentBlock[]): ContentBlock[]`, which turns a string into a single text block and returns an array as it is, and [`runTool`](#reporting-tool-calls).

## Image input

A `user` message can carry images next to text. Pass an array of blocks instead of a string:

```ts
import type { Message } from '@noetaris/harness-types'

const message: Message = {
  role: 'user',
  content: [
    { type: 'text', text: 'What is in this picture?' },
    { type: 'image', data: pngBytes.toString('base64'), mediaType: 'image/png' },
  ],
}
```

- `data` is raw base64 with no `data:` prefix. Adapters do not strip or check it.
- Only base64 is supported. URL sources are not supported yet.
- Only the `user` arm can carry images. `assistant` and `tool` messages stay text.
- `content: []` is allowed by the type, but providers may reject it. Don't send an empty array.
- `mediaType` is a plain string. Anthropic, OpenAI and Ollama check it and throw on types they do not accept. Gemini passes any value through and the provider decides. The accepted types differ per adapter. See the README of your adapter: [Anthropic](https://github.com/noetaris-lab/harness-anthropic), [OpenAI](https://github.com/noetaris-lab/harness-openai), [Gemini](https://github.com/noetaris-lab/harness-google), [Ollama](https://github.com/noetaris-lab/harness-ollama).
- The model must be able to read images. The adapters do not check this.
- An image block can carry `cachePoint: true`, like a text block. See [Prompt caching](#prompt-caching).
- Large images in session state are expensive to store. See [Large media in session state](https://github.com/noetaris-lab/harness/blob/main/LIMITATIONS.md).

## Cancelling a call

Pass an `AbortSignal` as `signal` to stop waiting for a call:

```ts
const response = await llm.invoke(messages, { signal: AbortSignal.timeout(30_000) })
```

- When the signal aborts, the adapter closes the HTTP request and `invoke()` rejects with `signal.reason`, not the provider SDK's own error. That is an `AbortError` `DOMException` for `controller.abort()` and a `TimeoutError` for `AbortSignal.timeout()`.
- Already aborted when `invoke()` is called: it rejects with no observer event.
- Aborted after `"llm.request"`: `"llm.error"` is emitted with `error: signal.reason`, then `invoke()` rejects with the same value.
- Aborting frees the caller and closes the connection. It does **not** guarantee that the provider stops the work or stops billing for it.

To tell a cancel from a failure, the caller checks `signal.aborted` (or `error === signal.reason`). An observer of `"llm.error"` does not see the signal. It can use `error.name` only for the default reasons: `AbortError` from `controller.abort()` with no argument, `TimeoutError` from `AbortSignal.timeout()`. A custom reason (`controller.abort(new Error('x'))`, `controller.abort('x')`) keeps its own name or has none.

**Inside a step**, the harness does not pass the run's signal for you. To let `run.stop()` cut the call, pass it yourself:

```ts
const response = await ctx.llm.invoke(state.messages, { signal: ctx.signal })
```

Why it is not automatic: without it, `run.stop()` waits for the step to finish and pauses at the step boundary. With it, the step's call rejects, so the step fails with `$error` and may take its `onError` route. Each step chooses which behaviour it wants.

## Prompt caching

Some providers can reuse the start of a prompt they have seen before (a *prefix*) and bill it at a lower price.

**Cache points.** Mark the end of a cacheable prefix with `cachePoint: true` on a text or image block:

```ts
const messages: Message[] = [{
  role: 'user',
  content: [
    { type: 'text', text: longDocument, cachePoint: true },
    { type: 'text', text: 'Summarise the document.' },
  ],
}]
```

- The provider may cache everything up to and including the marked block: the system prompt first, then the messages in order.
- What an adapter does with it depends on the provider: see the table below.
- It is a hint, not a guarantee. The provider decides whether a cache entry is written or read (for example, a prefix may be too short to cache).
- `cachePoint` takes only `true`. Omit the field for no point.
- Tool messages (`role: 'tool'`) cannot be marked.

| Adapter | What `cachePoint` does | Limit per request (system and messages together) |
|---|---|---|
| Anthropic | Sent as `cache_control` on the block. | 4. With the adapter's `autoCache` option on, the automatic marker takes one of the 4. |
| OpenAI | Sent as `prompt_cache_breakpoint` on the part, for gpt-5.6 and later and for model names the adapter does not know. Not sent, and not counted, for models known to be older: there it has no effect. | 3, on models that get the field. |
| Gemini | Not sent. Gemini caches prompt prefixes on its own. | None. |
| Ollama | Not sent. Ollama has no prompt-cache marker. | None. |

The Anthropic and OpenAI adapters throw before `"llm.request"` when a request has more points than the limit. An agent that runs on both stays within 3.

**Usage fields.** `LLMResponse.usage` (and the `"llm.response"` event's `tokens`) report:

| Field | Event field | Meaning |
|---|---|---|
| `inputTokens` | `input` | Total input tokens of the call, **cached tokens included**. Compare it with `contextWindowSize`. |
| `reasoningTokens?` | `reasoning?` | Output tokens spent on reasoning. A part of `outputTokens`, not added to it. Absent when the provider does not report it. |
| `cacheReadTokens?` | `cacheRead?` | Input tokens read from the cache. A part of `inputTokens`, not added to it. |
| `cacheWriteTokens?` | `cacheWrite?` | Input tokens written to the cache. A part of `inputTokens`, not added to it. |
| `cacheWriteTokensByTtl?` | `cacheWriteByTtl?` | `cacheWriteTokens` split by TTL. Keys are the provider's TTL labels; values add up to `cacheWriteTokens`. |

An absent cache field means the adapter cannot know. A present `0` is a real count (no cache hit, nothing written).

The uncached part, billed at the normal input price, is:

```
uncached = inputTokens − (cacheReadTokens ?? 0) − (cacheWriteTokens ?? 0)
```

**Writes by TTL.** A cache write's price depends on how long the entry lives. On Anthropic, a 5-minute write costs 1.25× the input price and a 1-hour write 2×. `cacheWriteTokensByTtl` splits `cacheWriteTokens` by TTL so each part can be priced:

```ts
// usage: { inputTokens: 2000, outputTokens: 50, cacheReadTokens: 0,
//          cacheWriteTokens: 1500, cacheWriteTokensByTtl: { '5m': 500, '1h': 1000 } }
const writeCost = Object.entries(usage.cacheWriteTokensByTtl ?? {})
  .reduce((sum, [ttl, tokens]) => sum + tokens * writePrice(ttl), 0)
```

- Keys are the provider's TTL labels (`'5m'`, `'1h'`, `'30m'`, ...). They are plain strings because the labels differ by provider.
- When present, the values add up to `cacheWriteTokens`.
- Absent means the adapter cannot tell the split, not that nothing was written. Each adapter's README lists the keys it reports; a reported key with `0` is a real count.

Which fields each adapter reports is in its README.

## System prompt

Pass the system prompt as the `system` option, a string or text blocks:

```ts
await llm.invoke(messages, { system: 'You are a careful reviewer. Answer in English.' })

await llm.invoke(messages, {
  system: [
    { type: 'text', text: styleGuide, cachePoint: true },
    { type: 'text', text: 'Review the diff below.' },
  ],
})
```

- Each adapter sends it in its provider's native system slot. See your adapter's README for the mapping.
- Text only: image blocks are not accepted.
- A block of the system prompt can carry `cachePoint`. The system prompt is the most stable prefix, so it is a good place for one.
- It is an option, not a `Message` role. It is not stored in the conversation, so pass it on every call. A session resumed later uses the prompt your code passes then, not an old one saved in state. There is exactly one system prompt per call.
- On `"llm.request"`, `system` is opt-in like `messages`: adapters include it only when input capture is on.

## Reporting tool calls

`runTool(ctx, call, fn, options?)` runs one tool call and reports it. It emits `"tool.call"`,
runs `fn` inside `ctx.within('tool.call', { toolCallId })`, then emits `"tool.result"` with
`durationMs`. If `fn` throws, `"tool.result"` carries the thrown value as `error` and the same
value is rethrown. It returns `fn`'s value.

```ts
import { runTool } from '@noetaris/harness-types'

// inside a step
const outputs = await Promise.all(
  state.toolCalls.map(call => runTool(ctx, call, () => toolImpls[call.name](call.input))),
)
```

- `ctx` is the step's `ctx` from `@noetaris/harness` 0.7 or later, or any object with `emit` and
  `within` (see `ToolRunContext`). With an OTel observer, the tool's span is the active span while
  `fn` runs, so a sub agent or an instrumented HTTP call made by the tool nests under it. See the
  [OTel bridge](https://github.com/noetaris-lab/harness-otel) and its
  [GenAI extension](https://github.com/noetaris-lab/harness-otel-genai), which opens the `execute_tool` span.
- `options.captureIO` (default `false`) puts the call's `input` on `"tool.call"` and the tool's
  result on `"tool.result"`. They may contain sensitive data. The GenAI extension records them
  only when its `captureToolIO` option is on as well.
- `"tool.result"` always carries `error` when the tool threw, whatever `captureIO` says; a thrown
  `undefined` is reported as `Error('tool threw undefined')`.
- Calls made at the same time keep their own events, told apart by `toolCallId`.

## Installation

```sh
pnpm add @noetaris/harness-types
```

Requires Node.js ≥ 22.

## Usage

```ts
import type { LLM, Message, LLMResponse, InvokeOptions } from '@noetaris/harness-types'

class MyAdapter implements LLM {
  async invoke(messages: Message[], options?: InvokeOptions): Promise<LLMResponse> {
    // options.tools, options.signal, options.system
    // ...
  }
}
```

A caller, inside a step:

```ts
const response = await ctx.llm.invoke(state.messages, {
  system: 'You are a helpful assistant.',
  tools,
  signal: ctx.signal,
})
```

An adapter that handles image input can use `toBlocks()` to treat a string and an array the same way:

```ts
import { toBlocks } from '@noetaris/harness-types'

for (const block of toBlocks(message.content)) {
  if (block.type === 'text') {
    // block.text
  } else {
    // block.data (base64) and block.mediaType
  }
}
```

`toBlocks` is a value import, not a type import. An adapter that calls it needs `@noetaris/harness-types` installed at runtime, not only at build time.

## Related Packages

- [`@noetaris/harness`](https://github.com/noetaris-lab/harness) — core execution engine
- [`@noetaris/harness-anthropic`](https://github.com/noetaris-lab/harness-anthropic) — Anthropic Claude adapter
- [`@noetaris/harness-openai`](https://github.com/noetaris-lab/harness-openai) — OpenAI adapter
- [`@noetaris/harness-google`](https://github.com/noetaris-lab/harness-google) — Google Gemini adapter
- [`@noetaris/harness-ollama`](https://github.com/noetaris-lab/harness-ollama) — Ollama adapter

## License

MIT
