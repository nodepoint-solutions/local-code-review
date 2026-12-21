import type { JSX, ReactNode } from 'react'
import styles from './RefreshBanner.module.css'

interface Props {
  icon: ReactNode
  message: string
  onRefresh: () => void
  loading: boolean
}

/** A bar under the nav bar with a message and a Refresh button. */
export default function RefreshBanner({ icon, message, onRefresh, loading }: Props): JSX.Element {
  return (
    <div className={styles.banner} role="status">
      <div className={styles.left}>
        {icon}
        <span>{message}</span>
      </div>
      <button onClick={onRefresh} disabled={loading}>
        {loading ? (
          <>
            <svg
              className={styles.spin}
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
            Refreshing…
          </>
        ) : (
          'Refresh'
        )}
      </button>
    </div>
  )
}
