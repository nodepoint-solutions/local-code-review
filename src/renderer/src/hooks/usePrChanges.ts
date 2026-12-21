import { useEffect, useState } from 'react'
import type { PrChanges, PrDetail } from '../../../shared/types'

export const PR_CHANGE_CHECK_INTERVAL_MS = 10_000

/**
 * How the PR's branches moved since its diff was loaded, or null. Checks when
 * the window gains focus and on an interval while the page is visible, so
 * that a hidden window costs nothing. Open PRs only.
 */
export function usePrChanges(
  repoPath: string | undefined,
  prDetail: PrDetail | null
): PrChanges | null {
  const [changes, setChanges] = useState<PrChanges | null>(null)
  const prId = prDetail?.pr.id
  const open = prDetail?.pr.status === 'open'
  const baseSha = prDetail?.baseSha
  const compareSha = prDetail?.compareSha

  useEffect(() => {
    setChanges(null)
    if (!repoPath || !prId || !open || !baseSha || !compareSha) return
    const path = repoPath
    const id = prId
    const loaded = { baseSha, compareSha }

    let cancelled = false
    let checking = false
    async function check(): Promise<void> {
      if (checking || document.visibilityState !== 'visible') return
      checking = true
      try {
        const result = await window.api.getPrChanges(path, id, loaded)
        if (cancelled || (result !== null && 'error' in result)) return
        setChanges((previous) => (sameChanges(previous, result) ? previous : result))
      } finally {
        checking = false
      }
    }

    const timer = setInterval(check, PR_CHANGE_CHECK_INTERVAL_MS)
    window.addEventListener('focus', check)
    return () => {
      cancelled = true
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [repoPath, prId, open, baseSha, compareSha])

  return changes
}

/** Equal results keep the previous object, so that a repeat check does not re-render the screen. */
function sameChanges(a: PrChanges | null, b: PrChanges | null): boolean {
  if (a === null || b === null) return a === b
  return a.newCommits === b.newCommits && a.rewritten === b.rewritten && a.baseMoved === b.baseMoved
}
