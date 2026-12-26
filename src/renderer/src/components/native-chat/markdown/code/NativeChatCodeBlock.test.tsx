// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { NativeChatCodeBlock } from './NativeChatCodeBlock'

// The grammar's wasm can't load here; a marker stands in for the colored tokens.
vi.mock('./NativeChatHighlightedCode', () => ({
  NativeChatHighlightedCode: ({ code }: { code: string }) => <span data-token="">{code}</span>
}))

it('follows the saved wrap setting until a block has its own override', () => {
  const previousSettings = useAppStore.getState().settings
  const settings = getDefaultSettings('/fixture')
  const setWrap = (nativeChatCodeWrap: boolean) =>
    act(() => useAppStore.setState({ settings: { ...settings, nativeChatCodeWrap } }))
  const line = 'x'.repeat(200)
  const isWrapped = (container: HTMLElement) =>
    container.querySelector('pre')?.classList.contains('whitespace-pre-wrap')

  try {
    useAppStore.setState({ settings })
    const { container, unmount } = render(<NativeChatCodeBlock>{line}</NativeChatCodeBlock>)

    expect(isWrapped(container)).toBe(false)
    setWrap(true)
    expect(isWrapped(container)).toBe(true)
    unmount()

    const fresh = render(<NativeChatCodeBlock>{line}</NativeChatCodeBlock>)
    expect(isWrapped(fresh.container)).toBe(true)
    fireEvent.click(within(fresh.container).getByRole('button', { name: 'Disable line wrap' }))
    expect(isWrapped(fresh.container)).toBe(false)
    setWrap(false)
    setWrap(true)
    expect(isWrapped(fresh.container)).toBe(false)
  } finally {
    cleanup()
    useAppStore.setState({ settings: previousSettings })
  }
})
