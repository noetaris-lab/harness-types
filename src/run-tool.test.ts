import { describe, it, expect, expectTypeOf, vi, afterEach } from 'vitest'
import { runTool } from './index.js'
import type { ToolRunContext, ToolCall } from './index.js'

interface Emitted { name: string; payload: Record<string, unknown> }

// A fake step ctx. emit records every event; within is a passthrough unless `recordWithin`
// is set, in which case it logs entry/exit around fn and records its arguments.
function fakeCtx(opts: { recordWithin?: boolean; onEmit?: (name: string) => void } = {}) {
  const events: Emitted[] = []
  const log: string[] = []
  const withinCalls: Array<{ type: string; payload: unknown }> = []
  const ctx: ToolRunContext = {
    emit(name, payload) {
      log.push(`emit:${name}`)
      events.push({ name, payload: payload as Record<string, unknown> })
      opts.onEmit?.(name)
    },
    async within(type, payload, fn) {
      if (!opts.recordWithin) return fn()
      withinCalls.push({ type, payload })
      log.push('within>')
      try {
        return await fn()
      } finally {
        log.push('<within')
      }
    },
  }
  return { ctx, events, log, withinCalls }
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

const call: ToolCall = { id: 'tc-1', name: 'lookup', input: { q: 'x' } }

describe('runTool', () => {

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns the tool value and emits one call/result pair with a passthrough within', async () => {
    // arrange
    const { ctx, events } = fakeCtx()

    // act
    const result = await runTool(ctx, call, async () => 'out')

    // assert
    expect(result).toBe('out')
    expect(events).toEqual([
      { name: 'tool.call', payload: { toolName: 'lookup', toolCallId: 'tc-1' } },
      { name: 'tool.result', payload: { toolName: 'lookup', toolCallId: 'tc-1', durationMs: expect.any(Number) } },
    ])
  })

  it('emits tool.call before the scope and tool.result after it', async () => {
    // arrange
    const { ctx, log } = fakeCtx({ recordWithin: true })

    // act
    await runTool(ctx, call, async () => { log.push('fn'); return 1 })

    // assert
    expect(log).toEqual(['emit:tool.call', 'within>', 'fn', '<within', 'emit:tool.result'])
  })

  it('asks for the scope of the tool.call event by its id', async () => {
    // arrange
    const { ctx, withinCalls } = fakeCtx({ recordWithin: true })

    // act
    await runTool(ctx, call, async () => 1)

    // assert
    expect(withinCalls).toHaveLength(1)
    expect(withinCalls[0]!.type).toBe('tool.call')
    expect(withinCalls[0]!.payload).toEqual({ toolCallId: 'tc-1' })
  })

  it('emits tool.result with the error and rethrows the same value when the tool rejects', async () => {
    // arrange
    const { ctx, events } = fakeCtx()
    const failure = new Error('tool failed')

    // act
    const run = runTool(ctx, call, async () => { throw failure })

    // assert
    await expect(run).rejects.toBe(failure)
    expect(events).toHaveLength(2)
    expect(events[1]).toEqual({ name: 'tool.result', payload: { toolName: 'lookup', toolCallId: 'tc-1', durationMs: expect.any(Number), error: failure } })
    expect(events[1]!.payload.error).toBe(failure)
  })

  it('treats a synchronous throw from the tool as a failure', async () => {
    // arrange
    const { ctx, events } = fakeCtx()
    const failure = new Error('sync')
    const fn = (() => { throw failure }) as unknown as () => Promise<never>

    // act
    const run = runTool(ctx, call, fn)

    // assert
    await expect(run).rejects.toBe(failure)
    expect(events[1]!.name).toBe('tool.result')
    expect(events[1]!.payload.error).toBe(failure)
  })

  it('reports a non-Error rejection value as is', async () => {
    // arrange
    const { ctx, events } = fakeCtx()

    // act
    const run = runTool(ctx, call, () => Promise.reject('boom'))

    // assert
    await expect(run).rejects.toBe('boom')
    expect(events[1]!.payload.error).toBe('boom')
  })

  it('reports a thrown undefined as an Error and rethrows undefined', async () => {
    // arrange
    const { ctx, events } = fakeCtx()

    // act
    const run = runTool(ctx, call, () => Promise.reject(undefined))

    // assert
    await expect(run).rejects.toBeUndefined()
    const error = events[1]!.payload.error
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('tool threw undefined')
  })

  it('puts input on tool.call and result on tool.result with captureIO', async () => {
    // arrange
    const { ctx, events } = fakeCtx()
    const value = { rows: 3 }

    // act
    await runTool(ctx, call, async () => value, { captureIO: true })

    // assert
    expect(events[0]!.payload).toEqual({ toolName: 'lookup', toolCallId: 'tc-1', input: call.input })
    expect(events[0]!.payload.input).toBe(call.input)
    expect(events[1]!.payload).toEqual({ toolName: 'lookup', toolCallId: 'tc-1', durationMs: expect.any(Number), result: value })
    expect(events[1]!.payload.result).toBe(value)
  })

  it('includes a result of undefined with captureIO', async () => {
    // arrange
    const { ctx, events } = fakeCtx()

    // act
    await runTool(ctx, call, async () => undefined, { captureIO: true })

    // assert
    expect('result' in events[1]!.payload).toBe(true)
  })

  it('carries input and error but no result on a failure with captureIO', async () => {
    // arrange
    const { ctx, events } = fakeCtx()
    const failure = new Error('tool failed')

    // act
    await runTool(ctx, call, async () => { throw failure }, { captureIO: true }).catch(() => {})

    // assert
    expect(events[0]!.payload.input).toBe(call.input)
    expect(events[1]!.payload).toEqual({ toolName: 'lookup', toolCallId: 'tc-1', durationMs: expect.any(Number), error: failure })
  })

  it('measures durationMs over the tool body only', async () => {
    // arrange — emitting costs 1000ms, the tool body 50ms
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const ok = fakeCtx({ onEmit: () => { now += 1000 } })
    const bad = fakeCtx({ onEmit: () => { now += 1000 } })

    // act
    await runTool(ok.ctx, call, async () => { now += 50; return 1 })
    await runTool(bad.ctx, call, async () => { now += 50; throw new Error('x') }).catch(() => {})

    // assert
    expect(ok.events[1]!.payload.durationMs).toBe(50)
    expect(bad.events[1]!.payload.durationMs).toBe(50)
  })

  it('keeps concurrent calls apart', async () => {
    // arrange
    const { ctx, events } = fakeCtx()
    const d1 = deferred<string>()
    const d2 = deferred<string>()
    const call2: ToolCall = { id: 'tc-2', name: 'lookup', input: {} }

    // act
    const both = Promise.all([
      runTool(ctx, call, () => d1.promise, { captureIO: true }),
      runTool(ctx, call2, () => d2.promise, { captureIO: true }),
    ])
    d2.resolve('r2')
    d1.resolve('r1')
    const results = await both

    // assert
    expect(results).toEqual(['r1', 'r2'])
    expect(events).toHaveLength(4)
    const resultFor = (id: string) => events.filter(e => e.name === 'tool.result' && e.payload.toolCallId === id)
    expect(resultFor('tc-1')).toHaveLength(1)
    expect(resultFor('tc-1')[0]!.payload.result).toBe('r1')
    expect(resultFor('tc-2')).toHaveLength(1)
    expect(resultFor('tc-2')[0]!.payload.result).toBe('r2')
  })

  it('does not run the tool when the tool.call listener throws', async () => {
    // arrange
    const listenerError = new Error('listener')
    const { ctx, events } = fakeCtx({ onEmit: name => { if (name === 'tool.call') throw listenerError } })
    const fn = vi.fn(async () => 1)

    // act
    const run = runTool(ctx, call, fn)

    // assert
    await expect(run).rejects.toBe(listenerError)
    expect(fn).not.toHaveBeenCalled()
    expect(events.map(e => e.name)).toEqual(['tool.call'])
  })

  it('propagates a throwing tool.result listener, replacing the tool outcome', async () => {
    // arrange
    const listenerError = new Error('listener')
    const onEmit = (name: string) => { if (name === 'tool.result') throw listenerError }
    const ok = fakeCtx({ onEmit })
    const bad = fakeCtx({ onEmit })

    // act
    const okRun = runTool(ok.ctx, call, async () => 1)
    const badRun = runTool(bad.ctx, call, async () => { throw new Error('tool failed') })

    // assert
    await expect(okRun).rejects.toBe(listenerError)
    await expect(badRun).rejects.toBe(listenerError)
  })

  it('accepts a harness-like step ctx and rejects one without within', () => {
    interface StepCtxLike {
      emit: (name: string, payload?: unknown) => void
      within: <T>(type: string, payload: unknown, fn: () => Promise<T>) => Promise<T>
      interrupt: (prompt: unknown, id?: string) => Promise<unknown>
    }
    expectTypeOf<StepCtxLike>().toExtend<ToolRunContext>()

    const emitOnly = { emit: (_name: string, _payload?: unknown) => {} }
    // @ts-expect-error — within is required
    void (() => runTool(emitOnly, call, async () => 1))
  })

  it('returns the tool value type', () => {
    const { ctx } = fakeCtx()
    expectTypeOf(runTool(ctx, call, async () => 42)).toEqualTypeOf<Promise<number>>()
  })
})
