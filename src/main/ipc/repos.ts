import { ipcMain, dialog } from 'electron'
import os from 'os'
import path from 'path'
import type Database from 'better-sqlite3'
import { insertRepo, listRepos, touchRepo } from '../db/repos'
import { syncDiscoveredRepos, registerAgentRepo } from '../services/repo-service'
import { listRepoActivity } from '../services/repo-activity'
import { drainPendingRepos } from '../../shared/agent-bridge'
import { getSetting, setSetting } from '../db/settings'
import { isGitRepo } from '../git/branches'
import { scanForRepos, scanForReviewRepos } from '../git/scanner'
import { checkGlobalGitignore, installGlobalGitignore } from '../gitignore'
import { ReviewStore } from '../../shared/review-store'

const store = new ReviewStore()

export function registerRepoHandlers(
  db: Database.Database,
  onRepoAdded?: (repoPath: string) => void
): void {
  // Where folder pickers start: beside the repositories the user already has
  const projectsFolder = (): string => {
    const latest = listRepos(db)[0]
    return getSetting(db, 'scan_base_dir') ?? (latest ? path.dirname(latest.path) : os.homedir())
  }

  ipcMain.handle('repos:list', async () => {
    try {
      // Repos an agent opened a PR in, whether or not the event reached us
      for (const repoPath of drainPendingRepos()) {
        if (registerAgentRepo(db, repoPath)) onRepoAdded?.(repoPath)
      }

      const baseDir = getSetting(db, 'scan_base_dir')
      if (baseDir) {
        const discovered = await scanForReviewRepos(baseDir)
        for (const repoPath of syncDiscoveredRepos(db, discovered)) {
          onRepoAdded?.(repoPath)
        }
      }
      const repos = listRepos(db)
      // Picks up a repository whose disk was not mounted at launch
      for (const repo of repos) onRepoAdded?.(repo.path)
      return repos
    } catch {
      return []
    }
  })

  ipcMain.handle('repos:open', async () => {
    try {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: 'Select a Git Repository',
        defaultPath: projectsFolder(),
      })
      if (result.canceled || !result.filePaths[0]) return { error: 'cancelled' }

      const repoPath = result.filePaths[0]
      const valid = await isGitRepo(repoPath)
      if (!valid) return { error: 'not-a-git-repo' }

      const name = path.basename(repoPath)
      const repo = insertRepo(db, repoPath, name)
      touchRepo(db, repo.id)
      onRepoAdded?.(repoPath)
      return { repo }
    } catch (err) {
      return { error: 'unexpected', message: (err as Error).message }
    }
  })

  ipcMain.handle('repos:add-by-path', async (_event, repoPath: string) => {
    try {
      const valid = await isGitRepo(repoPath)
      if (!valid) return { error: 'not-a-git-repo' }

      const name = path.basename(repoPath)
      const repo = insertRepo(db, repoPath, name)
      touchRepo(db, repo.id)
      onRepoAdded?.(repoPath)
      return { repo }
    } catch (err) {
      return { error: 'unexpected', message: (err as Error).message }
    }
  })

  ipcMain.handle('repos:list-activity', () => {
    try {
      return listRepoActivity(db, store)
    } catch {
      return []
    }
  })

  ipcMain.handle('repos:get-setting', (_event, key: string) => {
    try {
      return getSetting(db, key)
    } catch {
      return null
    }
  })

  ipcMain.handle('repos:set-setting', (_event, key: string, value: string) => {
    try {
      setSetting(db, key, value)
    } catch {
      // non-fatal
    }
  })

  ipcMain.handle('repos:scan', async () => {
    try {
      const baseDir = getSetting(db, 'scan_base_dir')
      if (!baseDir) return []
      return await scanForRepos(baseDir)
    } catch {
      return []
    }
  })

  ipcMain.handle('repos:open-scan-dir-picker', async () => {
    try {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: 'Select your projects directory',
        defaultPath: projectsFolder(),
      })
      if (result.canceled || !result.filePaths[0]) return null
      return result.filePaths[0]
    } catch {
      return null
    }
  })

  ipcMain.handle('repos:reset', () => {
    try {
      db.exec('DELETE FROM repositories; DELETE FROM settings;')
    } catch {
      // non-fatal
    }
  })

  ipcMain.handle('gitignore:check-global', async () => {
    return checkGlobalGitignore()
  })

  ipcMain.handle('gitignore:install-global', async () => {
    return installGlobalGitignore()
  })
}
