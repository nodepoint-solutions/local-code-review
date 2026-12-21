import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, renderHook, waitFor } from '@testing-library/react'
import { usePrChanges } from '../hooks/usePrChanges'
import { installMockApi } from './helpers/mock-api'
import type { PrDetail } from '../../../shared/types'

const detail = {
  pr: { id: 'pr1', status: 'open' },
  baseSha: 'b'.repeat(40),
  compareSha: 'c'.repeat(40),
} as PrDetail

describe('usePrChanges', () => {
  it('keeps the same result while the changes stay the same, so the screen does not re-render', async () => {
    installMockApi({
      getPrChanges: vi
        .fn()
        .mockImplementation(async () => ({ newCommits: 2, rewritten: false, baseMoved: false })),
    })
    const { result } = renderHook(() => usePrChanges('/work/repo', detail))

    await act(async () => {
      fireEvent.focus(window)
    })
    await waitFor(() => expect(result.current).not.toBeNull())
    const first = result.current

    await act(async () => {
      fireEvent.focus(window)
    })
    expect(window.api.getPrChanges).toHaveBeenCalledTimes(2)
    expect(result.current).toBe(first)
  })
})
