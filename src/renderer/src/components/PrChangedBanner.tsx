import type { JSX } from 'react'
import RefreshBanner from './RefreshBanner'
import type { PrChanges } from '../../../shared/types'

interface Props {
  changes: PrChanges
  onRefresh: () => void
  loading: boolean
}

function describe({ newCommits, rewritten, baseMoved }: PrChanges): string {
  const parts: string[] = []
  if (newCommits > 0) parts.push(`${newCommits} new commit${newCommits === 1 ? '' : 's'}`)
  if (rewritten) parts.push('the branch was rewritten')
  if (baseMoved) parts.push('the base branch has moved')
  const list =
    parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return `This PR has new changes: ${list}.`
}

export default function PrChangedBanner({ changes, onRefresh, loading }: Props): JSX.Element {
  return (
    <RefreshBanner
      icon={
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="23 4 23 10 17 10" />
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
        </svg>
      }
      message={describe(changes)}
      onRefresh={onRefresh}
      loading={loading}
    />
  )
}
