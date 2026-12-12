import { describe, expect, it } from 'vitest'

import { sanitizeRendererSettingsUpdate } from './renderer-settings-update'

describe('sanitizeRendererSettingsUpdate', () => {
  it('strips main-owned consent grants and keeps ordinary settings', () => {
    const sanitized = sanitizeRendererSettingsUpdate({
      theme: 'dark',
      appSchemeHandoffGrants: ['steam:'],
      pluginExternalHostGrants: { 'some.plugin': ['example.com'] }
    })
    expect(sanitized).toEqual({ theme: 'dark' })
  })
})
