export interface MetricSummary {
  count: number
  sum?: number
  p95?: number
}

const MAX_SAMPLES = 1000

interface Series {
  count: number
  sum: number
  samples: number[]
}

/**
 * 轻量指标采集：连接耗时、每秒行数、命令耗时、插件熔断等都落在这里
 * （spec §12.3）。只保留最近 1000 个样本，内存有界。
 */
export class Metrics {
  private readonly series = new Map<string, Series>()

  inc(name: string, by = 1): void {
    const s = this.get(name)
    s.count += by
  }

  observe(name: string, ms: number): void {
    const s = this.get(name)
    s.count += 1
    s.sum += ms
    s.samples.push(ms)
    if (s.samples.length > MAX_SAMPLES) s.samples.splice(0, s.samples.length - MAX_SAMPLES)
  }

  snapshot(): Record<string, MetricSummary> {
    const out: Record<string, MetricSummary> = {}
    for (const [name, s] of this.series) {
      const summary: MetricSummary = { count: s.count }
      if (s.samples.length > 0) {
        summary.sum = s.sum
        summary.p95 = percentile(s.samples, 0.95)
      }
      out[name] = summary
    }
    return out
  }

  sampleCount(name: string): number {
    return this.series.get(name)?.samples.length ?? 0
  }

  reset(): void {
    this.series.clear()
  }

  private get(name: string): Series {
    let s = this.series.get(name)
    if (s === undefined) {
      s = { count: 0, sum: 0, samples: [] }
      this.series.set(name, s)
    }
    return s
  }
}

function percentile(samples: number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[index] as number
}
