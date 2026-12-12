// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import CommentMarkdown from './CommentMarkdown'

afterEach(cleanup)

/** Render-level check that a chat link's href survives to the anchor: this is what rehype-sanitize
 *  stripping the href before urlTransform runs would have broken, so the transform alone was not
 *  enough to catch it. */
describe('CommentMarkdown link scheme handoff', () => {
  it('keeps app-scheme hrefs like steam:// on the anchor', () => {
    const view = render(<CommentMarkdown content="[Play](steam://store/1355090)" />)
    const link = view.getByRole('link', { name: 'Play' })
    expect(link.getAttribute('href')).toBe('steam://store/1355090')
  })

  it('keeps app-scheme hrefs on an extension surface too', () => {
    const view = render(
      <CommentMarkdown
        content="[Play](steam://store/1355090)"
        extension={{ remarkPlugins: [], sanitizeAttributes: {}, components: {} }}
      />
    )
    const link = view.getByRole('link', { name: 'Play' })
    expect(link.getAttribute('href')).toBe('steam://store/1355090')
  })

  it('blanks script and renderer-internal schemes', () => {
    const view = render(
      <CommentMarkdown
        content={[
          '[a](javascript:alert(1))',
          '',
          '[b](data:text/html,x)',
          '',
          '[c](about:blank)',
          '',
          '[d](blob:https://example.com/x)'
        ].join('\n')}
      />
    )
    // A blanked href renders the anchor without href, which drops its link role.
    for (const name of ['a', 'b', 'c', 'd']) {
      expect(view.getByText(name).getAttribute('href')).toBeNull()
    }
  })

  it('gates file: hrefs behind allowFileUriLinks', () => {
    const content = '[f](file:/home/x/file.md)'
    const gated = render(<CommentMarkdown content={content} />)
    expect(gated.getByText('f').getAttribute('href')).toBeNull()
    gated.unmount()

    const open = render(<CommentMarkdown content={content} allowFileUriLinks />)
    expect(open.getByRole('link', { name: 'f' }).getAttribute('href')).toBe('file:/home/x/file.md')
  })

  it('keeps a trusted inline image src', () => {
    const src = 'data:image/png;base64,iVBORw0KGgo='
    const view = render(<CommentMarkdown content={`![Shot](${src})`} />)
    expect(view.getByAltText('Shot').getAttribute('src')).toBe(src)
  })
})
