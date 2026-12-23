import { describe, expect, it } from 'vitest'
import { renderMarkdown, safeUrl } from '../src/lib/markdown'

describe('report markdown', () => {
  it('escapes embedded HTML', () => {
    const html = renderMarkdown('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>')
    expect(html).not.toMatch(/<img|<script/)
    expect(html).toContain('&lt;script&gt;')
  })
  it('keeps only web and mail links, and loads no images', () => {
    const html = renderMarkdown(
      '[a](javascript:alert(1)) [b](data:text/html,x) [c](file:///x) [d](/x) ![e](https://example.com/e.png)',
    )
    expect(html).not.toMatch(/href="(javascript|data|file|\/)/)
    expect(html).not.toContain('<img')
    expect(renderMarkdown('[ok](https://example.com)')).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">',
    )
  })
  it('demotes headings under the section heading', () => {
    expect(renderMarkdown('## Uso')).toContain('<h4>Uso</h4>')
  })
  it('rejects unsafe pull request links', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeUrl('https://example.com/pr/1')).toBe('https://example.com/pr/1')
  })
})
