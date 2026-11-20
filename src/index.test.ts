import { describe, it, expectTypeOf, expect } from 'vitest'
import type { Message, Tool, ToolCall, ProviderState, LLMResponse, LLM, ToolCallEvent, ToolResultEvent, LLMRequestEvent, LLMUsageEvent, LLMErrorEvent, ContentBlock, TextBlock, ImageBlock, InvokeOptions } from './index.js'
import { toBlocks } from './index.js'

describe('Message discriminated union', () => {

  it('user variant excludes toolCallId and toolCalls after narrowing', () => {
    const msg: Message = { role: 'user', content: 'hello' }
    if (msg.role === 'user') {
      // @ts-expect-error — toolCallId must not leak onto user variant
      void msg.toolCallId
      // @ts-expect-error — toolCalls must not leak onto user variant
      void msg.toolCalls
    }
  })

  it('assistant variant excludes toolCallId after narrowing', () => {
    const msg: Message = { role: 'assistant', toolCalls: [{ id: 'tc-1', name: 'search', input: {} }] }
    if (msg.role === 'assistant') {
      // @ts-expect-error — toolCallId must not leak onto assistant variant
      void msg.toolCallId
    }
  })

  it('tool variant requires toolCallId and excludes toolCalls after narrowing', () => {
    const msg: Message = { role: 'tool', toolCallId: 'tc-1', content: 'result' }
    if (msg.role === 'tool') {
      // @ts-expect-error — toolCalls must not leak onto tool variant
      void msg.toolCalls
    }
    // @ts-expect-error — toolCallId is required on tool variant
    const _missing: Message = { role: 'tool', content: 'result' }
    void _missing
  })

})

describe('Tool', () => {

  it('has no invoke method', () => {
    expectTypeOf<Tool>().not.toHaveProperty('invoke')
  })

})

describe('ToolCall', () => {

  it('types input as unknown, not any', () => {
    const call: ToolCall = { id: 'tc-1', name: 'lookup', input: { key: 'value' } }
    expectTypeOf(call.input).toEqualTypeOf<unknown>()
  })

  it('all fields are required', () => {
    // @ts-expect-error — id is required
    const _noId: ToolCall = { name: 'lookup', input: null }
    void _noId
    // @ts-expect-error — name is required
    const _noName: ToolCall = { id: 'tc-1', input: null }
    void _noName
  })

  it('compiles without providerState', () => {
    const call: ToolCall = { id: 'tc-1', name: 'lookup', input: {} }
    expect(call.providerState).toBeUndefined()
  })

  it('accepts providerState keyed by provider', () => {
    const call: ToolCall = {
      id: 'tc-1',
      name: 'lookup',
      input: {},
      providerState: { gemini: { thoughtSignature: 'c2ln' }, anthropic: [{ type: 'thinking' }] },
    }
    expectTypeOf(call.providerState).toEqualTypeOf<ProviderState | undefined>()
    expect(call.providerState?.gemini).toEqual({ thoughtSignature: 'c2ln' })
  })

  it('types ProviderState values as unknown', () => {
    expectTypeOf<ProviderState['anthropic']>().toEqualTypeOf<unknown>()
    expectTypeOf<ProviderState['gemini']>().toEqualTypeOf<unknown>()
    expectTypeOf<ProviderState['openai']>().toEqualTypeOf<unknown>()
    expectTypeOf<ProviderState['other']>().toEqualTypeOf<unknown>()
  })

})

describe('LLMResponse', () => {

  it('rejects stopReason values outside the defined union', () => {
    // @ts-expect-error — "stop" is not a valid stopReason
    const _bad1: LLMResponse = { text: '', toolCalls: [], stopReason: 'stop' }
    void _bad1
    // @ts-expect-error — "length" is not a valid stopReason
    const _bad2: LLMResponse = { text: '', toolCalls: [], stopReason: 'length' }
    void _bad2
  })

  it('accepts stopReason "refusal"', () => {
    const response: LLMResponse = { text: '', toolCalls: [], stopReason: 'refusal', usage: { inputTokens: 1, outputTokens: 0 } }
    expect(response.stopReason).toBe('refusal')
  })

  it('stopReason is exactly end, tool_use, max_tokens or refusal', () => {
    expectTypeOf<LLMResponse['stopReason']>().toEqualTypeOf<'end' | 'tool_use' | 'max_tokens' | 'refusal'>()
  })

  it('providerStopReason is an optional string carrying the raw provider value', () => {
    expectTypeOf<LLMResponse['providerStopReason']>().toEqualTypeOf<string | undefined>()
    const response: LLMResponse = { text: '', toolCalls: [], stopReason: 'refusal', providerStopReason: 'content_filter', usage: { inputTokens: 1, outputTokens: 0 } }
    expect(response.providerStopReason).toBe('content_filter')
    const _withoutRaw: LLMResponse = { text: 'hi', toolCalls: [], stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 } }
    void _withoutRaw
  })

  it('reasoning is an optional string', () => {
    expectTypeOf<LLMResponse['reasoning']>().toEqualTypeOf<string | undefined>()
    const response: LLMResponse = { text: '4', reasoning: 'Two plus two is four.', toolCalls: [], stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 } }
    expect(response.reasoning).toBe('Two plus two is four.')
  })

  it('toolCalls is required and cannot be omitted', () => {
    // @ts-expect-error — toolCalls is required, not optional
    const _bad: LLMResponse = { text: 'hello', stopReason: 'end' }
    void _bad
  })

})

describe('LLM', () => {

  it('a plain object with matching invoke signature satisfies LLM without class inheritance', () => {
    const adapter = {
      invoke: async (_messages: Message[], _options?: { tools?: Tool[] }): Promise<LLMResponse> => ({
        text: 'response',
        toolCalls: [],
        stopReason: 'end',
        usage: { inputTokens: 0, outputTokens: 0 },
      })
    }
    expectTypeOf(adapter).toExtend<LLM>()
  })

  it('invoke takes InvokeOptions', () => {
    expectTypeOf<Parameters<LLM['invoke']>[1]>().toEqualTypeOf<InvokeOptions | undefined>()
  })

})

describe('InvokeOptions', () => {

  it('has exactly tools, signal and system', () => {
    expectTypeOf<InvokeOptions>().toEqualTypeOf<{ tools?: Tool[]; signal?: AbortSignal; system?: string | TextBlock[] }>()
  })

  it('system takes a string or text blocks and rejects image blocks', () => {
    const _string: InvokeOptions = { system: 'be brief' }
    const _blocks: InvokeOptions = { system: [{ type: 'text', text: 'x', cachePoint: true }] }
    // @ts-expect-error — the system prompt is text only
    const _image: InvokeOptions = { system: [{ type: 'image', data: 'AAAA', mediaType: 'image/png' }] }
    void _string
    void _blocks
    void _image
  })

})

describe('ToolCallEvent and ToolResultEvent', () => {

  describe('ToolResultEvent optional field presence', () => {

    it('result and error are absent when not provided on ToolResultEvent', () => {
      // arrange
      const event: ToolResultEvent = {
        toolName: 'search',
        toolCallId: 'tc-abc',
        durationMs: 42,
      }

      // act / assert
      expect(event.result).toBeUndefined()
      expect(event.error).toBeUndefined()
    })

    it('input is absent when not provided on ToolCallEvent', () => {
      // arrange
      const event: ToolCallEvent = {
        toolName: 'search',
        toolCallId: 'tc-abc',
      }

      // act / assert
      expect(event.input).toBeUndefined()
    })

    it('result and error can coexist on a single ToolResultEvent', () => {
      // arrange
      const event: ToolResultEvent = {
        toolName: 'search',
        toolCallId: 'tc-abc',
        durationMs: 100,
        result: { hits: 3 },
        error: new Error('partial failure'),
      }

      // act / assert
      expect(event.result).toEqual({ hits: 3 })
      expect(event.error).toBeInstanceOf(Error)
    })

  })

  describe('toolCallId correlation', () => {

    it('toolCallId is equal on a matching ToolCallEvent and ToolResultEvent pair', () => {
      // arrange
      const callEvent: ToolCallEvent = {
        toolName: 'read_file',
        toolCallId: 'tc-xyz-999',
        input: { path: '/tmp/data.txt' },
      }
      const resultEvent: ToolResultEvent = {
        toolName: 'read_file',
        toolCallId: 'tc-xyz-999',
        durationMs: 87,
        result: 'file contents here',
      }

      // act / assert
      expect(callEvent.toolCallId).toBe(resultEvent.toolCallId)
      expect(callEvent.toolCallId).toBe('tc-xyz-999')
    })

  })

})

describe('LLMRequestEvent optional field presence', () => {

  it('returns undefined for messages and tools when constructed with only required fields', () => {
    // arrange
    const event: LLMRequestEvent = { callId: 'call-1', modelId: 'gpt-4o', providerName: 'openai' }

    // act
    const messages = event.messages
    const tools = event.tools

    // assert
    expect(messages).toBeUndefined()
    expect(tools).toBeUndefined()
  })

  it('carries exact values for all four fields when constructed with messages and tools', () => {
    // arrange
    const msgs: Message[] = [{ role: 'user', content: 'hello' }]
    const tools: Tool[] = [{ name: 'search', description: 'web search', inputSchema: {} }]
    const event: LLMRequestEvent = { callId: 'call-1', modelId: 'claude-3-opus', providerName: 'anthropic', messages: msgs, tools: tools }

    // act
    const modelId = event.modelId
    const providerName = event.providerName
    const eventMessages = event.messages
    const eventTools = event.tools

    // assert
    expect(modelId).toBe('claude-3-opus')
    expect(providerName).toBe('anthropic')
    expect(eventMessages).toBe(msgs)
    expect(eventTools).toBe(tools)
  })

})

describe('LLMUsageEvent backward-compatible output field', () => {

  it('output is undefined when LLMUsageEvent is constructed without it', () => {
    // arrange
    const event: LLMUsageEvent = { callId: 'call-1', tokens: { input: 10, output: 5 }, modelId: 'gemini-1.5-pro', stopReason: 'end', providerName: 'google' }

    // act
    const output = event.output

    // assert
    expect(output).toBeUndefined()
  })

  it('output holds the exact supplied value when included in LLMUsageEvent', () => {
    // arrange
    const response: LLMResponse = { text: 'hello', toolCalls: [], stopReason: 'end', usage: { inputTokens: 8, outputTokens: 12 } }
    const event: LLMUsageEvent = { callId: 'call-1', tokens: { input: 8, output: 12 }, modelId: 'llama3', stopReason: 'end', providerName: 'ollama', output: response }

    // act
    const output = event.output

    // assert
    expect(output).toBe(response)
  })

})

describe('LLMRequestEvent', () => {

  it('rejects an event without callId', () => {
    // @ts-expect-error — callId is required
    const _noCallId: LLMRequestEvent = { modelId: 'gpt-4o', providerName: 'openai' }
    void _noCallId
  })

  it('types messages as Message[] and tools as Tool[]', () => {
    expectTypeOf<LLMRequestEvent['messages']>().toEqualTypeOf<Message[] | undefined>()
    expectTypeOf<LLMRequestEvent['tools']>().toEqualTypeOf<Tool[] | undefined>()
  })

  it('types system as string or text blocks', () => {
    expectTypeOf<LLMRequestEvent['system']>().toEqualTypeOf<string | TextBlock[] | undefined>()
  })

})

describe('LLMUsageEvent', () => {

  it('rejects an event without callId', () => {
    // @ts-expect-error — callId is required
    const _noCallId: LLMUsageEvent = { tokens: { input: 1, output: 1 }, modelId: 'gpt-4o', stopReason: 'end', providerName: 'openai' }
    void _noCallId
  })

  it('types output as LLMResponse', () => {
    expectTypeOf<LLMUsageEvent['output']>().toEqualTypeOf<LLMResponse | undefined>()
  })

  it('tokens has input, output and optional reasoning / cacheRead / cacheWrite / cacheWriteByTtl', () => {
    expectTypeOf<LLMUsageEvent['tokens']>().toEqualTypeOf<{ input: number; output: number; reasoning?: number; cacheRead?: number; cacheWrite?: number; cacheWriteByTtl?: Record<string, number> }>()
  })

  it('tokens.cacheWriteByTtl is omitted, not set to undefined', () => {
    const _omitted: LLMUsageEvent['tokens'] = { input: 10, output: 2, cacheWrite: 5 }
    // @ts-expect-error — omit the field when the split is unknown
    const _undefined: LLMUsageEvent['tokens'] = { input: 10, output: 2, cacheWrite: 5, cacheWriteByTtl: undefined }
    void _omitted
    void _undefined
  })

})

describe('LLMErrorEvent', () => {

  it('requires callId, modelId, providerName and error', () => {
    const _complete: LLMErrorEvent = { callId: 'call-1', modelId: 'gpt-4o', providerName: 'openai', error: new Error('boom') }
    void _complete
    // @ts-expect-error — callId is required
    const _noCallId: LLMErrorEvent = { modelId: 'gpt-4o', providerName: 'openai', error: new Error('boom') }
    void _noCallId
    // @ts-expect-error — modelId is required
    const _noModelId: LLMErrorEvent = { callId: 'call-1', providerName: 'openai', error: new Error('boom') }
    void _noModelId
    // @ts-expect-error — providerName is required
    const _noProvider: LLMErrorEvent = { callId: 'call-1', modelId: 'gpt-4o', error: new Error('boom') }
    void _noProvider
    // @ts-expect-error — error is required
    const _noError: LLMErrorEvent = { callId: 'call-1', modelId: 'gpt-4o', providerName: 'openai' }
    void _noError
  })

  it('types error as unknown', () => {
    expectTypeOf<LLMErrorEvent['error']>().toEqualTypeOf<unknown>()
  })

})

describe('LLMResponse.usage presence and content', () => {

  it('returns inputTokens and outputTokens from usage when contextWindowSize is present', () => {
    // arrange
    const response: LLMResponse = {
      text: 'hello',
      toolCalls: [],
      stopReason: 'end',
      usage: { inputTokens: 150, outputTokens: 42, contextWindowSize: 200000 },
    }

    // act / assert
    expect(response.usage.inputTokens).toBe(150)
    expect(response.usage.outputTokens).toBe(42)
    expect(response.usage.contextWindowSize).toBe(200000)
  })

  it('contextWindowSize is a positive integer when present', () => {
    // arrange
    const response: LLMResponse = {
      text: '',
      toolCalls: [],
      stopReason: 'tool_use',
      usage: { inputTokens: 1000, outputTokens: 0, contextWindowSize: 128000 },
    }

    // act / assert
    expect(response.usage.contextWindowSize).toBeGreaterThan(0)
    expect(Number.isInteger(response.usage.contextWindowSize)).toBe(true)
  })

})

describe('LLMResponse.usage when contextWindowSize is unknown', () => {

  it('usage is present with valid token counts when contextWindowSize is undefined', () => {
    // arrange
    const response: LLMResponse = {
      text: 'result',
      toolCalls: [],
      stopReason: 'max_tokens',
      usage: { inputTokens: 500, outputTokens: 100 },
    }

    // act / assert
    expect(response.usage).toBeDefined()
    expect(response.usage.inputTokens).toBe(500)
    expect(response.usage.outputTokens).toBe(100)
    expect(response.usage.contextWindowSize).toBeUndefined()
  })

})

describe('LLMResponse.usage cache fields', () => {

  it('cache fields are optional numbers', () => {
    expectTypeOf<LLMResponse['usage']['cacheReadTokens']>().toEqualTypeOf<number | undefined>()
    expectTypeOf<LLMResponse['usage']['cacheWriteTokens']>().toEqualTypeOf<number | undefined>()
  })

  it('cacheWriteTokensByTtl maps any TTL label to a token count', () => {
    expectTypeOf<LLMResponse['usage']['cacheWriteTokensByTtl']>().toEqualTypeOf<Record<string, number> | undefined>()
  })

  it('reasoningTokens is an optional number', () => {
    expectTypeOf<LLMResponse['usage']['reasoningTokens']>().toEqualTypeOf<number | undefined>()
    const usage: LLMResponse['usage'] = { inputTokens: 10, outputTokens: 30, reasoningTokens: 25 }
    expect(usage.reasoningTokens).toBe(25)
  })

  it('cacheWriteTokensByTtl is omitted, not set to undefined', () => {
    const _omitted: LLMResponse['usage'] = { inputTokens: 10, outputTokens: 2, cacheWriteTokens: 5 }
    // @ts-expect-error — omit the field when the split is unknown
    const _undefined: LLMResponse['usage'] = { inputTokens: 10, outputTokens: 2, cacheWriteTokens: 5, cacheWriteTokensByTtl: undefined }
    void _omitted
    void _undefined
  })

})

describe('LLMUsageEvent.contextWindowSize field', () => {

  it('LLMUsageEvent.contextWindowSize equals LLMResponse.usage.contextWindowSize for same invocation', () => {
    // arrange
    const response: LLMResponse = {
      text: 'ok',
      toolCalls: [],
      stopReason: 'end',
      usage: { inputTokens: 200, outputTokens: 50, contextWindowSize: 100000 },
    }
    // exactOptionalPropertyTypes requires narrowing before assigning optional field
    const cwSize = response.usage.contextWindowSize
    const event: LLMUsageEvent = {
      callId: 'call-1',
      tokens: { input: 200, output: 50 },
      modelId: 'test-model',
      stopReason: 'end',
      providerName: 'test-provider',
      ...(cwSize !== undefined ? { contextWindowSize: cwSize } : {}),
    }

    // act / assert
    expect(event.contextWindowSize).toBe(response.usage.contextWindowSize)
    expect(event.contextWindowSize).toBe(100000)
  })

  it('LLMUsageEvent.contextWindowSize is undefined when adapter does not know', () => {
    // arrange
    const event: LLMUsageEvent = {
      callId: 'call-1',
      tokens: { input: 100, output: 30 },
      modelId: 'unknown-model',
      stopReason: 'end',
      providerName: 'test-provider',
    }

    // act / assert
    expect(event.contextWindowSize).toBeUndefined()
  })

})

describe('Utilization computation pattern', () => {

  function computeUtilization(usage: LLMResponse['usage']): number | undefined {
    if (usage.contextWindowSize !== undefined) {
      return usage.inputTokens / usage.contextWindowSize
    }
    return undefined
  }

  it('computes utilization when contextWindowSize is defined', () => {
    // arrange
    const usage = { inputTokens: 50000, outputTokens: 1000, contextWindowSize: 200000 }

    // act / assert
    expect(computeUtilization(usage)).toBe(0.25)
  })

  it('returns undefined utilization when contextWindowSize is absent', () => {
    // arrange
    const usage = { inputTokens: 50000, outputTokens: 1000 }

    // act / assert
    expect(computeUtilization(usage)).toBeUndefined()
  })

})

describe('toBlocks', () => {

  it('wraps a string in a single text block', () => {
    // act / assert
    expect(toBlocks('hi')).toEqual([{ type: 'text', text: 'hi' }])
  })

  it('returns the same array reference when given blocks', () => {
    // arrange
    const blocks: ContentBlock[] = [
      { type: 'text', text: 'look' },
      { type: 'image', data: 'AAAA', mediaType: 'image/png' },
    ]

    // act / assert
    expect(toBlocks(blocks)).toBe(blocks)
  })

  it('returns an empty array for an empty array without throwing', () => {
    // act / assert
    expect(toBlocks([])).toEqual([])
  })

  it('keeps an empty string as one empty text block, not an empty array', () => {
    // act / assert
    expect(toBlocks('')).toEqual([{ type: 'text', text: '' }])
  })

})

describe('ContentBlock and the widened user message', () => {

  it('still accepts string content on the user arm', () => {
    const msg: Message = { role: 'user', content: 'hi' }
    void msg
  })

  it('accepts a text block and an image block on the user arm', () => {
    const msg: Message = {
      role: 'user',
      content: [
        { type: 'text', text: 'Check my work' },
        { type: 'image', data: 'AAAA', mediaType: 'image/png' },
      ],
    }
    void msg
  })

  it('requires mediaType on an image block', () => {
    // @ts-expect-error — mediaType is required; adapters cannot build a request without it
    const _image: ImageBlock = { type: 'image', data: 'AAAA' }
    void _image
  })

  it('does not widen the assistant or tool arms', () => {
    const blocks: ContentBlock[] = [{ type: 'text', text: 'x' }]
    // @ts-expect-error — assistant content stays a plain string
    const _assistant: Message = { role: 'assistant', content: blocks }
    // @ts-expect-error — tool content stays a plain string
    const _tool: Message = { role: 'tool', toolCallId: 'tc-1', content: blocks }
    void _assistant
    void _tool
  })

  it('is TextBlock | ImageBlock and narrows on type', () => {
    expectTypeOf<ContentBlock>().toEqualTypeOf<TextBlock | ImageBlock>()

    // cast keeps the declared type as the full union; a bare literal would be narrowed on assignment
    const block = { type: 'image', data: 'AAAA', mediaType: 'image/png' } as ContentBlock
    if (block.type === 'image') {
      expectTypeOf(block.data).toBeString()
      expectTypeOf(block.mediaType).toBeString()
    } else {
      // @ts-expect-error — data exists only on the image arm
      void block.data
    }
  })

})

describe('cachePoint', () => {

  it('TextBlock and ImageBlock take cachePoint: true only', () => {
    expectTypeOf<TextBlock['cachePoint']>().toEqualTypeOf<true | undefined>()
    expectTypeOf<ImageBlock['cachePoint']>().toEqualTypeOf<true | undefined>()
    // @ts-expect-error — only true marks a point; omit the field otherwise
    const _textFalse: TextBlock = { type: 'text', text: 'x', cachePoint: false }
    // @ts-expect-error — an explicit undefined is not a way to say "no point"
    const _textUndefined: TextBlock = { type: 'text', text: 'x', cachePoint: undefined }
    // @ts-expect-error — only true marks a point; omit the field otherwise
    const _imageFalse: ImageBlock = { type: 'image', data: 'AAAA', mediaType: 'image/png', cachePoint: false }
    // @ts-expect-error — an explicit undefined is not a way to say "no point"
    const _imageUndefined: ImageBlock = { type: 'image', data: 'AAAA', mediaType: 'image/png', cachePoint: undefined }
    void _textFalse
    void _textUndefined
    void _imageFalse
    void _imageUndefined
  })

  it('a user message can mark a text and an image block', () => {
    const msg: Message = {
      role: 'user',
      content: [
        { type: 'text', text: 'doc', cachePoint: true },
        { type: 'image', data: 'AAAA', mediaType: 'image/png', cachePoint: true },
      ],
    }
    void msg
  })

  it('a tool message cannot carry a cache point', () => {
    // @ts-expect-error — tool results cannot be marked
    const _tool: Message = { role: 'tool', toolCallId: 'tc-1', content: 'x', cachePoint: true }
    void _tool
  })

  it('toBlocks leaves cachePoint as given', () => {
    // arrange
    const blocks: ContentBlock[] = [
      { type: 'text', text: 'look' },
      { type: 'image', data: 'AAAA', mediaType: 'image/png', cachePoint: true },
    ]

    // act
    const fromString = toBlocks('hi')
    const fromArray = toBlocks(blocks)

    // assert
    expect(fromString).toEqual([{ type: 'text', text: 'hi' }])
    expect('cachePoint' in fromString[0]!).toBe(false)
    expect(fromArray).toBe(blocks)
    expect(fromArray[1]?.cachePoint).toBe(true)
  })

})
