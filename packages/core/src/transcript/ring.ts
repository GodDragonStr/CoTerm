import type { TranscriptLine } from './types.js'

/**
 * 定长环形缓冲：超出容量丢最旧的行，保证十万行输出不会吃满内存
 * （spec Review Focus 4）。用游标而非数组 shift，避免 O(n²)。
 */
export class LineRing {
  private readonly items: Array<TranscriptLine | undefined>
  private head = 0
  private count = 0

  constructor(private readonly cap: number) {
    if (!Number.isInteger(cap) || cap <= 0) throw new Error('LineRing 容量必须是正整数')
    this.items = new Array<TranscriptLine | undefined>(cap)
  }

  push(line: TranscriptLine): void {
    const index = (this.head + this.count) % this.cap
    this.items[index] = line
    if (this.count < this.cap) {
      this.count += 1
    } else {
      this.head = (this.head + 1) % this.cap
    }
  }

  size(): number {
    return this.count
  }

  toArray(): TranscriptLine[] {
    const out: TranscriptLine[] = []
    for (let i = 0; i < this.count; i++) {
      const line = this.items[(this.head + i) % this.cap]
      if (line !== undefined) out.push(line)
    }
    return out
  }

  at(index: number): TranscriptLine | undefined {
    if (index < 0 || index >= this.count) return undefined
    return this.items[(this.head + index) % this.cap]
  }
}
