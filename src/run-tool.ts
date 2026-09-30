import type { ToolCall, ToolCallEvent, ToolResultEvent } from './index.js'

/**
 * The part of a step ctx {@link runTool} needs. The `@noetaris/harness` step ctx (0.7 and
 * later) satisfies it structurally.
 */
export interface ToolRunContext {
  emit(name: string, payload?: unknown): void
  within<T>(type: string, payload: unknown, fn: () => Promise<T>): Promise<T>
}

export interface RunToolOptions {
  /**
   * Put the tool's `input` on `"tool.call"` and its `result` on `"tool.result"`. They may
   * contain sensitive data. Default: `false`.
   */
  captureIO?: boolean
}

/**
 * Run one tool call and report it: emits `"tool.call"`, runs `fn` inside the observer's scope
 * for that event (`ctx.within('tool.call', { toolCallId })`), then emits `"tool.result"` with
 * `durationMs` — and `error` when `fn` threw, in which case the same value is rethrown.
 * Returns `fn`'s value.
 *
 * @example
 * ```ts
 * const outputs = await Promise.all(
 *   res.toolCalls.map(call => runTool(ctx, call, () => toolImpls[call.name](call.input))),
 * )
 * ```
 */
export async function runTool<T>(
  ctx: ToolRunContext,
  call: Pick<ToolCall, 'id' | 'name' | 'input'>,
  fn: () => Promise<T>,
  options?: RunToolOptions,
): Promise<T> {
  const captureIO = options?.captureIO === true
  const base = { toolName: call.name, toolCallId: call.id }
  const callEvent: ToolCallEvent = captureIO ? { ...base, input: call.input } : base
  ctx.emit('tool.call', callEvent)

  const start = Date.now()
  let value: T
  try {
    value = await ctx.within('tool.call', { toolCallId: call.id }, fn)
  } catch (error) {
    const failed: ToolResultEvent = {
      ...base,
      durationMs: Date.now() - start,
      // Consumers read `error !== undefined` as "the tool failed", so a thrown undefined is named.
      error: error === undefined ? new Error('tool threw undefined') : error,
    }
    ctx.emit('tool.result', failed)
    throw error
  }
  const succeeded: ToolResultEvent = captureIO
    ? { ...base, durationMs: Date.now() - start, result: value }
    : { ...base, durationMs: Date.now() - start }
  ctx.emit('tool.result', succeeded)
  return value
}
