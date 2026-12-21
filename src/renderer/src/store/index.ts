import { create } from 'zustand'
import type { Repository, DiscoveredRepo, PrDetail } from '../../../shared/types'

type Theme = 'dark' | 'light'

export interface UpdateInfo {
  version: string
  url: string
  dmgUrl: string | null
}

interface AppState {
  theme: Theme
  setTheme: (theme: Theme) => void

  repos: Repository[]
  setRepos: (repos: Repository[]) => void

  selectedRepo: Repository | null
  setSelectedRepo: (repo: Repository | null) => void

  scanResults: DiscoveredRepo[]
  setScanResults: (results: DiscoveredRepo[]) => void

  scanInProgress: boolean
  setScanInProgress: (inProgress: boolean) => void

  prDetail: PrDetail | null
  setPrDetail: (detail: PrDetail | null) => void

  diffView: 'unified' | 'split'
  setDiffView: (view: 'unified' | 'split') => void

  reviewPanelOpen: boolean
  setReviewPanelOpen: (open: boolean) => void

  /** The newer release the update banner offers, set by the hourly check and by the manual check in Settings */
  update: UpdateInfo | null
  setUpdate: (update: UpdateInfo | null) => void

  /** A dismissed version stays hidden from the hourly check for the rest of the session */
  dismissedUpdateVersion: string | null
  dismissUpdate: () => void
}

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem('theme')
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // ignore
  }
  return 'light'
}

export const useStore = create<AppState>((set) => ({
  theme: getInitialTheme(),
  setTheme: (theme) => {
    try {
      localStorage.setItem('theme', theme)
    } catch {
      /* ignore */
    }
    set({ theme })
  },

  repos: [],
  setRepos: (repos) => set({ repos }),

  selectedRepo: null,
  setSelectedRepo: (repo) => set({ selectedRepo: repo }),

  scanResults: [],
  setScanResults: (results) => set({ scanResults: results }),

  scanInProgress: false,
  setScanInProgress: (inProgress) => set({ scanInProgress: inProgress }),

  prDetail: null,
  setPrDetail: (detail) => set({ prDetail: detail }),

  diffView: 'unified',
  setDiffView: (view) => set({ diffView: view }),

  reviewPanelOpen: false,
  setReviewPanelOpen: (open) => set({ reviewPanelOpen: open }),

  update: null,
  setUpdate: (update) => set({ update }),

  dismissedUpdateVersion: null,
  dismissUpdate: () =>
    set((state) => ({ dismissedUpdateVersion: state.update?.version ?? null, update: null })),
}))
