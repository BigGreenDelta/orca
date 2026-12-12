import { describe, expect, it } from 'vitest'
import {
  isCustomAppSchemeUrl,
  normalizePrivilegedExternalUrl
} from './privileged-window-navigation'

describe('normalizePrivilegedExternalUrl', () => {
  it('allows exact Orca support mailto and safe http(s) URLs', () => {
    expect(normalizePrivilegedExternalUrl('mailto:help@stably.ai')).toBe('mailto:help@stably.ai')
    expect(normalizePrivilegedExternalUrl('  MAILTO:Help@Stably.ai  ')).toBe(
      'MAILTO:Help@Stably.ai'
    )
    expect(normalizePrivilegedExternalUrl('https://console.onorca.dev')).toBe(
      'https://console.onorca.dev/'
    )
  })

  it('rejects arbitrary mailto recipients, query headers, and non-http schemes', () => {
    expect(
      normalizePrivilegedExternalUrl('mailto:help@stably.ai?body=hello&attach=/etc/passwd')
    ).toBeNull()
    expect(
      normalizePrivilegedExternalUrl('mailto:help@stably.ai?bcc=attacker@example.com')
    ).toBeNull()
    expect(normalizePrivilegedExternalUrl('mailto:someone-else@example.com')).toBeNull()
    expect(
      normalizePrivilegedExternalUrl('mailto:help@stably.ai%0Abcc:attacker@example.com')
    ).toBeNull()
    expect(normalizePrivilegedExternalUrl('javascript:alert(1)')).toBeNull()
    expect(normalizePrivilegedExternalUrl('file:///etc/passwd')).toBeNull()
    expect(normalizePrivilegedExternalUrl('filesystem:/home/x/file.md')).toBeNull()
  })

  it('hands custom app schemes like steam:// to the desktop', () => {
    expect(normalizePrivilegedExternalUrl('steam://store/1355090')).toBe('steam://store/1355090')
    expect(normalizePrivilegedExternalUrl('  Steam://Run/123  ')).toBe('Steam://Run/123')
    expect(normalizePrivilegedExternalUrl('data:text/html,x')).toBeNull()
    expect(normalizePrivilegedExternalUrl('blob:https://example.com/x')).toBeNull()
    expect(normalizePrivilegedExternalUrl('vbscript:msgbox(1)')).toBeNull()
  })

  it('does not hand Windows drive paths to the desktop as schemes', () => {
    expect(normalizePrivilegedExternalUrl('C:/Windows/System32/calc.exe')).toBeNull()
    expect(normalizePrivilegedExternalUrl('c:\\Windows\\System32\\calc.exe')).toBeNull()
  })
})

describe('isCustomAppSchemeUrl', () => {
  it('accepts app schemes like steam:// for consent-gated handoff', () => {
    expect(isCustomAppSchemeUrl('steam://store/1355090')).toBe(true)
    expect(isCustomAppSchemeUrl('Steam://Run/123')).toBe(true)
  })

  it('rejects HTTP(S), mailto, renderer-internal, script and drive-path URLs', () => {
    expect(isCustomAppSchemeUrl('https://console.onorca.dev')).toBe(false)
    expect(isCustomAppSchemeUrl('mailto:help@stably.ai')).toBe(false)
    expect(isCustomAppSchemeUrl('about:blank')).toBe(false)
    expect(isCustomAppSchemeUrl('blob:https://example.com/x')).toBe(false)
    expect(isCustomAppSchemeUrl('data:text/html,x')).toBe(false)
    expect(isCustomAppSchemeUrl('file:///etc/passwd')).toBe(false)
    expect(isCustomAppSchemeUrl('filesystem:/home/x/file.md')).toBe(false)
    expect(isCustomAppSchemeUrl('javascript:alert(1)')).toBe(false)
    expect(isCustomAppSchemeUrl('vbscript:msgbox(1)')).toBe(false)
    expect(isCustomAppSchemeUrl('C:/Windows/System32/calc.exe')).toBe(false)
  })
})
