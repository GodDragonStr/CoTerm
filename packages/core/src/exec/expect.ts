export interface ExpectResult {
  matched: string
  buffer: string
}

export interface ExpectHandle {
  /** 喂入新文本；命中即返回 matched（并 resolve promise），否则只更新 buffer。 */
  feed(text: string): { matched?: string; buffer: string }
  promise: Promise<ExpectResult>
  cancel(reason?: string): void
}

export interface ExpectOptions {
  patterns: RegExp[]
  timeoutMs: number
}

/**
 * expect 引擎：在流式文本里等一个模式出现。
 *
 * 关键点：模式必须能跨 chunk 命中（登录 banner 被 TCP 切开是常态），
 * 多个模式同时存在时取"文字位置最靠前"的那个，而不是列表里第一个。
 */
export function expectAny(o: ExpectOptions): ExpectHandle {
  let buffer = ''
  let settled = false
  // eslint-disable-next-line prefer-const -- 先声明后赋值，供 settle 闭包引用
  let timer: ReturnType<typeof setTimeout> | undefined
  let resolveFn: ((r: ExpectResult) => void) | undefined
  let rejectFn: ((e: Error) => void) | undefined

  const promise = new Promise<ExpectResult>((resolve, reject) => {
    resolveFn = resolve
    rejectFn = reject
  })
  // 调用方可能不 await（例如失败分支），避免 unhandled rejection 噪音
  promise.catch(() => {})

  const settle = (fn: () => void): void => {
    if (settled) return
    settled = true
    if (timer !== undefined) clearTimeout(timer)
    fn()
  }

  timer = setTimeout(() => {
    settle(() => rejectFn?.(new Error(`expect timeout after ${o.timeoutMs}ms: ${o.patterns.map(String).join(' | ')}`)))
  }, o.timeoutMs)

  function scan(): string | undefined {
    let best: { matched: string; index: number } | undefined
    for (const pattern of o.patterns) {
      const match = pattern.exec(buffer)
      if (match === null) continue
      if (best === undefined || match.index < best.index) best = { matched: match[0], index: match.index }
    }
    return best?.matched
  }

  return {
    feed(text: string): { matched?: string; buffer: string } {
      if (settled) return { buffer }
      buffer += text
      const matched = scan()
      if (matched === undefined) return { buffer }
      settle(() => resolveFn?.({ matched, buffer }))
      return { matched, buffer }
    },
    promise,
    cancel(reason?: string): void {
      settle(() => rejectFn?.(new Error(`cancelled: ${reason ?? 'no reason'}`)))
    },
  }
}
