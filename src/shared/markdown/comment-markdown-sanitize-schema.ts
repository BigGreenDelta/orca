import { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize'
import { GITHUB_CALLOUT_SANITIZE_ATTRIBUTE } from '../github/markdown/github-callouts'

export const commentMarkdownSanitizeSchema: SanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'details', 'summary', 'sub', 'sup', 'ins', 'kbd'],
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), 'href', 'title'],
    blockquote: [
      ...(defaultSchema.attributes?.blockquote ?? []),
      GITHUB_CALLOUT_SANITIZE_ATTRIBUTE
    ],
    details: [...(defaultSchema.attributes?.details ?? []), 'open'],
    img: [...(defaultSchema.attributes?.img ?? []), 'src', 'alt', 'title', 'width', 'height'],
    input: [...(defaultSchema.attributes?.input ?? []), 'type', 'checked', 'disabled'],
    code: [
      ...(defaultSchema.attributes?.code ?? []),
      ['className', 'language-math', 'math-inline', 'math-display']
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ['className', 'language-math', 'math-inline', 'math-display', 'whitespace-pre-wrap']
    ],
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      ['className', 'language-math', 'math-inline', 'math-display', 'whitespace-pre-wrap']
    ],
    td: [...(defaultSchema.attributes?.td ?? []), 'align'],
    th: [...(defaultSchema.attributes?.th ?? []), 'align']
  },
  protocols: {
    ...defaultSchema.protocols,
    // Users of this shared schema keep sanitize's href allow-list (plus file:). Chat renders through
    // commentMarkdownChatSanitizeSchema instead, where urlTransform gates file: (allowFileUriLinks).
    href: [...(defaultSchema.protocols?.href ?? []), 'file'],
    src: [...(defaultSchema.protocols?.src ?? []), 'data', 'blob', 'orca-jira-image']
  }
}

/**
 * Chat surface schema: leaves the href protocol check to the component's urlTransform, the
 * single gate, so app-scheme hrefs like steam:// survive to it instead of being dropped by
 * sanitize first. Only surfaces that render through a urlTransform use this; users of the
 * shared schema keep sanitize's own href allow-list.
 */
export const commentMarkdownChatSanitizeSchema: SanitizeSchema = {
  ...commentMarkdownSanitizeSchema,
  protocols: { ...commentMarkdownSanitizeSchema.protocols, href: undefined }
}

export const commentMarkdownAllowedTagNames: ReadonlySet<string> = new Set(
  (commentMarkdownSanitizeSchema.tagNames ?? []).map((name) => name.toLowerCase())
)
