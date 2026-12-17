import type { Element } from 'hast'
import { describe, expect, it } from 'vitest'
import { commentMarkdownUrlTransform } from './comment-markdown-sanitize'

const anchorNode: Element = { type: 'element', tagName: 'a', properties: {}, children: [] }
const imgNode: Element = { type: 'element', tagName: 'img', properties: {}, children: [] }

describe('commentMarkdownUrlTransform', () => {
  it('keeps http(s), mailto and relative hrefs', () => {
    expect(commentMarkdownUrlTransform('https://example.com/page', 'href', anchorNode)).toBe(
      'https://example.com/page'
    )
    expect(commentMarkdownUrlTransform('mailto:a@b.com', 'href', anchorNode)).toBe('mailto:a@b.com')
    expect(commentMarkdownUrlTransform('/relative/path', 'href', anchorNode)).toBe('/relative/path')
    expect(commentMarkdownUrlTransform('#anchor', 'href', anchorNode)).toBe('#anchor')
  })

  it('keeps custom app schemes such as steam://', () => {
    expect(commentMarkdownUrlTransform('steam://store/1355090', 'href', anchorNode)).toBe(
      'steam://store/1355090'
    )
    expect(commentMarkdownUrlTransform('Steam://Run/123', 'href', anchorNode)).toBe(
      'Steam://Run/123'
    )
  })

  it('blanks script and renderer-internal schemes', () => {
    expect(commentMarkdownUrlTransform('javascript:alert(1)', 'href', anchorNode)).toBe('')
    expect(commentMarkdownUrlTransform('data:text/html,x', 'href', anchorNode)).toBe('')
    expect(commentMarkdownUrlTransform('vbscript:msgbox(1)', 'href', anchorNode)).toBe('')
    expect(commentMarkdownUrlTransform('filesystem:/home/x', 'href', anchorNode)).toBe('')
    expect(commentMarkdownUrlTransform('about:blank', 'href', anchorNode)).toBe('')
    expect(commentMarkdownUrlTransform('blob:https://example.com/x', 'href', anchorNode)).toBe('')
  })

  it.each([
    'orca-connector-avatar',
    'orca-extension-api',
    'orca-jira-image',
    'orca-media',
    'orca-plugin-frame',
    'orca-plugin-image',
    'orca-preview'
  ])('blanks the in-app protocol %s', (scheme) => {
    expect(commentMarkdownUrlTransform(`${scheme}://x/y`, 'href', anchorNode)).toBe('')
    expect(commentMarkdownUrlTransform('ORCA-Preview://x/y', 'href', anchorNode)).toBe('')
  })

  it('does not treat Windows drive paths as app schemes', () => {
    expect(commentMarkdownUrlTransform('C:/Windows/System32/calc.exe', 'href', anchorNode)).toBe('')
  })

  it('leaves file: to the allowFileUriLinks gate', () => {
    expect(commentMarkdownUrlTransform('file:/home/x', 'href', anchorNode)).toBe('')
  })

  it('does not pass custom schemes through non-anchor keys', () => {
    expect(commentMarkdownUrlTransform('steam://x', 'src', imgNode)).toBe('')
    const divNode: Element = { type: 'element', tagName: 'div', properties: {}, children: [] }
    expect(commentMarkdownUrlTransform('steam://x', 'href', divNode)).toBe('')
  })
})
