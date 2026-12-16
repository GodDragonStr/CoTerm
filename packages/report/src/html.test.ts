import { describe, expect, it } from 'vitest'
import { renderReportHtml } from './html.js'
import type { TranscriptLine } from '@coterm/core/transcript/types'

const line = (n: number, text: string, spans?: TranscriptLine['spans']): TranscriptLine => ({
  n,
  t: 1_700_000_000_000 + n,
  text,
  raw: text,
  wrapped: false,
  kind: 'output',
  ...(spans === undefined ? {} : { spans }),
})

describe('报告 HTML 渲染', () => {
  it('标题与行内容被正确转义（防注入/防坏排版）', () => {
    const html = renderReportHtml({ title: '会话 <A&B>', sections: [{ title: '片段', lines: [line(1, '<script>x</script>')] }] })
    expect(html).toContain('会话 &lt;A&amp;B&gt;')
    expect(html).not.toContain('<script>x</script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('高亮区段按 span 样式着色，且不重复不重叠', () => {
    const html = renderReportHtml({
      title: 't',
      sections: [{ title: 's', lines: [line(1, '%Error 140303', [{ start: 0, end: 6, style: { fg: '#FF5555', bold: true } }])] }],
    })
    expect(html).toContain('color:#FF5555')
    expect(html).toContain('font-weight:700')
    expect(html).toContain('%Error</span>') // 高亮段在 span 内
    expect(html).toContain(' 140303')
  })

  it('越界 span 被夹紧，不会切坏文本', () => {
    const html = renderReportHtml({
      title: 't',
      sections: [{ title: 's', lines: [line(1, 'abc', [{ start: 1, end: 99, style: { fg: '#fff' } }])] }],
    })
    // 1..99 被夹到 1..3：前缀 'a' 原样、'bc' 进高亮 span，文本一个字符都不丢
    expect(html).toContain('a<span')
    expect(html).toContain('bc</span>')
    expect(html).toContain('color:#fff')
  })

  it('包含行号与生成时间，页脚可选', () => {
    const html = renderReportHtml({ title: 't', generatedAt: 1_700_000_000_000, sections: [], footer: '设备 rp2' })
    expect(html).toContain('生成时间')
    expect(html).toContain('设备 rp2')
  })

  it('多片段按顺序渲染并带行数', () => {
    const html = renderReportHtml({
      title: 't',
      sections: [
        { title: '第一段', lines: [line(1, 'a')] },
        { title: '第二段', lines: [line(2, 'b'), line(3, 'c')] },
      ],
    })
    expect(html.indexOf('第一段')).toBeLessThan(html.indexOf('第二段'))
    expect(html).toContain('2 行')
  })
})
