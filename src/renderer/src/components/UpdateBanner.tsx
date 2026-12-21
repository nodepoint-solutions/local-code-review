import { useEffect, useRef, useState, type JSX } from 'react'
import { UPDATE_AUTH_DECLINED } from '../../../shared/types'
import type { UpdateInfo } from '../store'
import styles from './UpdateBanner.module.css'

export default function UpdateBanner({
  info,
  onDismiss,
}: {
  info: UpdateInfo
  onDismiss: () => void
}): JSX.Element {
  const [installing, setInstalling] = useState(false)
  const [progress, setProgress] = useState<{ stage: string; pct: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const unsubRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!installing) return
    unsubRef.current = window.api.onUpdateProgress((data) => setProgress(data))
    return () => {
      unsubRef.current?.()
      unsubRef.current = null
    }
  }, [installing])

  async function handleInstall(): Promise<void> {
    if (!info.dmgUrl) return
    setInstalling(true)
    setError(null)
    setCancelled(false)
    const result = await window.api.installUpdate()
    if ('error' in result) {
      unsubRef.current?.()
      setInstalling(false)
      setProgress(null)
      if (result.error === UPDATE_AUTH_DECLINED) {
        // Declining the authorization dialog is a choice, not a failure —
        // fall back to the installable banner so a retry is one click away
        setCancelled(true)
      } else {
        setError(result.error)
      }
    }
    // On success the app quits — nothing more to do
  }

  function openUrl(): void {
    window.open(info.url)
  }

  // On macOS the banner stands in for the nav bar as the window's title bar,
  // because the window buttons sit at a fixed height that centres them in
  // the top 48px of the window
  const bannerClass =
    window.api.platform === 'darwin' ? `${styles.banner} ${styles.bannerMac}` : styles.banner

  if (installing) {
    return (
      <div className={bannerClass}>
        <span>
          {progress?.stage ?? 'Installing…'}
          {progress ? ` ${progress.pct}%` : ''}
        </span>
      </div>
    )
  }

  if (error) {
    return (
      <div className={bannerClass}>
        <span>
          Update failed ({error}) —{' '}
          <span className={styles.link} onClick={openUrl}>
            download manually
          </span>
        </span>
        <button onClick={onDismiss} className={styles.dismiss} title="Dismiss">
          ×
        </button>
      </div>
    )
  }

  return (
    <div className={bannerClass}>
      <span>
        {cancelled ? 'Update cancelled — version ' : 'Version '}
        <strong>{info.version}</strong> is {cancelled ? 'still ' : ''}available
      </span>
      {info.dmgUrl && window.api.platform === 'darwin' && (
        <button onClick={handleInstall} className={styles.install}>
          Install &amp; Relaunch
        </button>
      )}
      <span className={styles.link} onClick={openUrl}>
        Download manually
      </span>
      <button onClick={onDismiss} className={styles.dismiss} title="Dismiss">
        ×
      </button>
    </div>
  )
}
