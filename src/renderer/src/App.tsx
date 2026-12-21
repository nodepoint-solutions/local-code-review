import { useEffect, useState, type JSX } from 'react'
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import { useStore } from './store'
import UpdateBanner from './components/UpdateBanner'
import Home from './screens/Home'
import Repo from './screens/Repo'
import OpenPR from './screens/OpenPR'
import PR from './screens/PR'
import Settings from './screens/Settings'
import Setup from './screens/Setup'
import Demo from './screens/Demo'
import './App.css'

// Hourly keeps a long-running window current while staying far below the
// GitHub API limit of 60 unauthenticated requests per hour
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000

function ThemeApplier(): null {
  const { theme } = useStore()
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])
  return null
}

export default function App(): JSX.Element {
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null)
  const { setRepos, update, dismissUpdate } = useStore()

  useEffect(() => {
    window.api
      .getSetting('setup_complete')
      .then((val) => setSetupComplete(val === 'true'))
      .catch(() => setSetupComplete(false))
  }, [])

  // Load repositories up front so every route can resolve its repo — a reload
  // or deep link straight into a repo/PR screen renders without visiting Home.
  useEffect(() => {
    window.api
      .listRepos()
      .then(setRepos)
      .catch(() => {})
  }, [])

  // A dismissed version stays hidden for the rest of the session, so that the
  // hourly check only interrupts again when a newer release appears
  useEffect(() => {
    function check(): void {
      window.api
        .checkUpdate()
        .then((info) => {
          const { update: current, dismissedUpdateVersion, setUpdate } = useStore.getState()
          if (
            info &&
            info.version !== dismissedUpdateVersion &&
            current?.version !== info.version
          ) {
            setUpdate(info)
          }
        })
        .catch(() => {})
    }
    check()
    const timer = setInterval(check, UPDATE_CHECK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [])

  if (setupComplete === null) return <></>

  return (
    <HashRouter>
      <ThemeApplier />
      {update && <UpdateBanner key={update.version} info={update} onDismiss={dismissUpdate} />}
      <Routes>
        <Route path="/setup" element={<Setup onComplete={() => setSetupComplete(true)} />} />
        {!setupComplete ? (
          <Route path="*" element={<Navigate to="/setup" replace />} />
        ) : (
          <>
            <Route path="/demo" element={<Demo />} />
            <Route path="/" element={<Home />} />
            <Route path="/repo/:repoId" element={<Repo />} />
            <Route path="/repo/:repoId/open-pr" element={<OpenPR />} />
            <Route path="/repo/:repoId/pr/:prId" element={<PR />} />
            <Route path="/settings" element={<Settings />} />
          </>
        )}
      </Routes>
    </HashRouter>
  )
}
