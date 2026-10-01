# @noetaris/harness-types

Shared LLM type contract for the [@noetaris/harness](../core) ecosystem.

This package defines the common TypeScript interfaces that all LLM adapter packages implement. The core harness never imports these types — they are an ecosystem convention that lets adapters be structurally interchangeable.

## Overview

`@noetaris/harness-types` is a types package with zero dependencies and two small runtime helpers, `toBlocks()` and `runTool()`. It provides the canonical definitions for messages, tools, and the `LLM` interface — the surface that all adapters (Anthropic, OpenAI, Gemini, etc.) must satisfy.

## Types

| Type | Description |
|------|-------------|
| `Message` | Discriminated union: `{ role: 'user'; content: string \| ContentBlock[] }` \| `{ role: 'assistant'; content?: string; toolCalls?: ToolCall[] }` \| `{ role: 'tool'; toolCallId: string; content: string }` |
| `TextBlock` | `{ type: 'text'; text: string }` — a run of text inside a user message |
| `ImageBlock` | `{ type: 'image'; data: string; mediaType: string }` — an image inside a user message; `data` is raw base64 (see [Image input](#image-input)) |
| `ContentBlock` | `TextBlock \| ImageBlock` |
| `Tool` | `{ name: string; description: string; inputSchema: Record<string, unknown> }` |
| `ToolCall` | `{ id: string; name: string; input: unknown }` |
| `LLMResponse` | `{ text: string; toolCalls: ToolCall[]; stopReason: 'end' \| 'tool_use' \| 'max_tokens'; usage: { inputTokens: number; outputTokens: number; contextWindowSize?: number } }` — `usage` is always present; all adapters must populate it |
| `LLMRequestEvent` | `"llm.request"` payload: `{ callId: string; modelId: string; providerName: string; messages?: Message[]; tools?: Tool[] }` (`messages`/`tools` opt-in, the harness shapes passed to `invoke()`; `callId` pairs the event with its `"llm.response"` or `"llm.error"`) |
| `LLMUsageEvent` | `"llm.response"` payload: `{ callId: string; tokens: { input: number; output: number }; modelId: string; stopReason: LLMResponse['stopReason']; providerName: string; output?: LLMResponse; contextWindowSize?: number }` (`output` opt-in) |
| `LLMErrorEvent` | `"llm.error"` payload: `{ callId: string; modelId: string; providerName: string; error: unknown }` — emitted when the call throws after `"llm.request"`; `error` is the thrown value, which the adapter rethrows |
| `ToolCallEvent` | `"tool.call"` payload: `{ toolName: string; toolCallId: string; input?: unknown }` (`input` opt-in) |
| `ToolResultEvent` | `"tool.result"` payload: `{ toolName: string; toolCallId: string; durationMs: number; result?: unknown; error?: unknown }` (`result` opt-in; `error` is set whenever the tool threw) |
| `ToolRunContext` | `{ emit(name, payload?): void; within<T>(type, payload, fn): Promise<T> }` — the part of a step `ctx` that `runTool` needs |
| `RunToolOptions` | `{ captureIO?: boolean }` — options of `runTool` |
| `LLM` | `{ invoke(messages: Message[], options?: { tools?: Tool[] }): Promise<LLMResponse> }` |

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
- Large images in session state are expensive to store. See [Large media in session state](https://github.com/noetaris-lab/harness/blob/main/LIMITATIONS.md).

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
import type { LLM, Message, LLMResponse, Tool } from '@noetaris/harness-types'

class MyAdapter implements LLM {
  async invoke(messages: Message[], options?: { tools?: Tool[] }): Promise<LLMResponse> {
    // ...
  }
}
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

## License

MIT
