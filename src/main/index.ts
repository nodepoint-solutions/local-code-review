// src/main/index.ts
// better-sqlite3 uses __non_webpack_require__ to load its native .node binding;
// without this, electron-vite's bundled require would intercept the call and
// the native module would fail to load at runtime.
const globalScope = globalThis as Record<string, unknown>
globalScope.__non_webpack_require__ = require

import { app, BrowserWindow, Tray, Menu, nativeImage, shell, ipcMain } from 'electron'
import { join } from 'path'
import { homedir } from 'os'
import { writeFileSync, mkdirSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { getDb } from './db'
import { registerRepoHandlers } from './ipc/repos'
import { registerPrHandlers } from './ipc/prs'
import { registerReviewHandlers } from './ipc/reviews'
import { registerExportHandlers } from './ipc/export'
import { registerMcpHandlers } from './ipc/mcp'
import { McpManager } from './mcp-manager'
import { ReviewWatcher } from './review-watcher'
import { getSetting, setSetting } from './db/settings'
import { listRepos } from './db/repos'
import { registerAgentRepo } from './services/repo-service'
import { drainPendingRepos } from '../shared/agent-bridge'
import { refreshInstalledIntegrations } from './integrations'
import { checkForUpdate } from './update-check'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let mcpManager: McpManager | null = null
let reviewWatcher: ReviewWatcher | null = null
// True only when the window has been deliberately hidden to the tray (close button).
// Distinct from minimise (which keeps a dock presence) and fullscreen transitions.
let windowHiddenToTray = false

function syncDock(): void {
  if (process.platform !== 'darwin') return
  if (windowHiddenToTray) app.dock?.hide()
  else app.dock?.show()
}

function writeErrorLog(err: unknown): void {
  try {
    const logsDir = join(app.getPath('logs'), 'local-code-review')
    mkdirSync(logsDir, { recursive: true })
    const msg = `[${new Date().toISOString()}] ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`
    writeFileSync(join(logsDir, 'error.log'), msg, { flag: 'a' })
  } catch {
    // ignore — can't do anything if logging itself fails
  }
}

process.on('uncaughtException', (err) => {
  writeErrorLog(err)
})

process.on('unhandledRejection', (reason) => {
  writeErrorLog(reason)
})

/** Path to the resources directory — works both in dev and in packaged builds. */
function resourcesPath(): string {
  return is.dev ? join(__dirname, '../../resources') : process.resourcesPath
}

let updateTrayMenu: (() => void) | null = null

function createTray(db: ReturnType<typeof getDb>): void {
  const iconPath = join(resourcesPath(), 'iconTemplate.png')
  const icon = nativeImage.createFromPath(iconPath)
  icon.setTemplateImage(true)
  tray = new Tray(icon)

  function updateMenu(): void {
    const running = mcpManager?.running ?? false
    const menu = Menu.buildFromTemplate([
      {
        label: 'Open Interface',
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) {
            mainWindow = createWindow()
          } else if (mainWindow.isMinimized()) {
            mainWindow.restore()
          } else {
            mainWindow.show()
          }
        },
      },
      { type: 'separator' },
      {
        label: running ? 'MCP Server: Running ✓' : 'MCP Server: Stopped',
        click: () => {
          if (running) {
            mcpManager!.stop()
            setSetting(db, 'mcp_enabled', 'false')
          } else {
            mcpManager!.start()
            setSetting(db, 'mcp_enabled', 'true')
          }
          updateMenu()
          mainWindow?.webContents.send('mcp:status-changed', {
            running: mcpManager?.running ?? false,
          })
        },
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          mcpManager?.stop()
          reviewWatcher?.unwatchAll()
          app.quit()
        },
      },
    ])
    tray!.setContextMenu(menu)
    tray!.setToolTip('Local Code Review')
  }

  updateTrayMenu = updateMenu
  updateMenu()
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    // Fold traffic lights into the custom nav bar on macOS
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    // Vertically centre traffic lights within the 48px nav bar (buttons are ~12px tall)
    trafficLightPosition: process.platform === 'darwin' ? { x: 12, y: 16 } : undefined,
    // Window icon for Windows / Linux taskbar (macOS uses the bundle icon)
    icon: join(resourcesPath(), 'icon-512.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
    },
  })

  win.on('ready-to-show', () => win.show())

  if (process.platform === 'darwin') {
    // Show dock whenever window becomes visible or is restored from minimise.
    // We do NOT hook 'hide' here — fullscreen transitions also emit hide/show and would
    // incorrectly toggle the dock. Dock visibility is driven solely by windowHiddenToTray.
    win.on('show', () => {
      windowHiddenToTray = false
      syncDock()
    })
    win.on('restore', () => {
      windowHiddenToTray = false
      syncDock()
    })
  }

  win.webContents.on('render-process-gone', (_event, details) => {
    writeErrorLog(new Error(`Renderer process gone: ${details.reason} (exit ${details.exitCode})`))
  })

  win.webContents.on('did-fail-load', (_event, code, desc, url) => {
    writeErrorLog(new Error(`Renderer failed to load ${url}: [${code}] ${desc}`))
  })

  // Close → hide to tray so MCP server keeps running. Minimise uses native behaviour (→ dock).
  win.on('close', (e) => {
    if (mcpManager?.running) {
      e.preventDefault()
      windowHiddenToTray = true
      win.hide()
      syncDock()
    }
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

// In dev, use a separate userData dir so the dev instance doesn't conflict
// with the installed production app's single-instance lock and database.
// The agent bridge moves with it, so a dev instance owns its own socket and
// repo handoff file and the installed app keeps serving real agents.
if (is.dev) {
  app.setPath('userData', `${app.getPath('userData')}-dev`)
  process.env['LOCAL_REVIEW_STATE_DIR'] = join(homedir(), '.local-code-review-dev')
}

// Enforce single instance — prevents second launch from spawning a ghost dock icon
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) mainWindow.show()
      mainWindow.focus()
    }
  })
}

app.whenReady().then(() => {
  try {
    electronApp.setAppUserModelId('com.local-code-review')
    app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

    const db = getDb()

    // Bring the installed MCP config and skills up to this version's content,
    // so agents pick up new behaviour on launch instead of waiting for a trip
    // to Settings. Never fatal — a read-only config must not block start.
    // Production only: a dev instance points at its own build and state
    // directory, which the user's real tools must not be redirected to.
    if (!is.dev) {
      try {
        refreshInstalledIntegrations()
      } catch (err) {
        writeErrorLog(err)
      }
    }

    reviewWatcher = new ReviewWatcher({ onError: writeErrorLog })

    const watchRepo = (repoPath: string): void => {
      reviewWatcher?.watch(repoPath, (changedRepoPath) => {
        mainWindow?.webContents.send('review:updated', {
          repoPath: changedRepoPath,
          prId: null,
          reviewId: null,
        })
      })
    }

    /** Adds a repository an agent has just opened a PR in to the app. */
    const adoptAgentRepo = (repoPath: string): void => {
      if (!registerAgentRepo(db, repoPath)) return
      watchRepo(repoPath)
      mainWindow?.webContents.send('repos:changed')
    }

    mcpManager = new McpManager((event) => {
      switch (event.event) {
        case 'repo:registered':
          adoptAgentRepo(event.repoPath)
          break
        case 'pr:updated':
          mainWindow?.webContents.send('pr:updated', { repoPath: event.repoPath, prId: event.prId })
          break
        case 'review:updated':
          mainWindow?.webContents.send('review:updated', {
            repoPath: event.repoPath,
            prId: event.prId,
            reviewId: event.reviewId,
          })
          break
      }
    })
    mcpManager.onChildStart = () => {
      mainWindow?.webContents.send('mcp:status-changed', { running: true })
      updateTrayMenu?.()
    }
    mcpManager.onChildExit = () => {
      mainWindow?.webContents.send('mcp:status-changed', { running: false })
      updateTrayMenu?.()
    }
    mcpManager.onStderr = (line) => writeErrorLog(new Error(line))

    if (getSetting(db, 'mcp_enabled') !== 'false') {
      mcpManager.start()
    }

    // Repos an agent opened a PR in while the app was closed
    for (const repoPath of drainPendingRepos()) {
      registerAgentRepo(db, repoPath)
    }

    for (const repo of listRepos(db)) {
      watchRepo(repo.path)
    }

    // Watch every repo, including ones added later in the session, so review
    // changes written by agents surface in the UI without a restart
    registerRepoHandlers(db, watchRepo)
    registerPrHandlers(db)
    registerReviewHandlers(db)
    registerExportHandlers(db)
    registerMcpHandlers(
      db,
      mcpManager,
      () => mainWindow,
      () => updateTrayMenu?.()
    )

    // Only check for updates in production builds — never interrupt local dev
    ipcMain.handle('update:check', () => (is.dev ? null : checkForUpdate()))

    // The download address comes from the release itself rather than from the
    // renderer, because what it points to is installed with the user's rights
    ipcMain.handle('update:install', async () => {
      const { installUpdate } = await import('./update-installer')
      try {
        const update = await checkForUpdate()
        if (!update?.dmgUrl) return { error: 'No update is available to install' }
        await installUpdate(update.dmgUrl, update.dmgDigest, (stage, pct) => {
          mainWindow?.webContents.send('update:progress', { stage, pct })
        })
        return { success: true }
      } catch (err) {
        return { error: (err as Error).message }
      }
    })

    // Hide the dock icon — the tray owns the app lifecycle
    if (process.platform === 'darwin') {
      app.dock?.hide()
    }

    createTray(db)
    mainWindow = createWindow()

    // Guard prevents rapid successive activate events from spawning multiple windows.
    // On macOS dock-hidden apps, calling focus() inside the activate handler can
    // re-trigger activate, so we only show/create — never focus — from here.
    let _activating = false
    app.on('activate', () => {
      if (_activating) return
      _activating = true
      setTimeout(() => {
        _activating = false
      }, 500)

      if (!mainWindow || mainWindow.isDestroyed()) {
        mainWindow = createWindow()
      } else if (mainWindow.isMinimized()) {
        mainWindow.restore()
      } else if (!mainWindow.isVisible() && !mainWindow.isFullScreen()) {
        // Guard isFullScreen(): during the macOS fullscreen Space transition the window is
        // briefly not-visible; calling show() here would abort the animation and hide it.
        mainWindow.show()
      }
      // Do NOT call focus() — triggers re-entrant activate on dock-hidden macOS apps
    })
  } catch (err) {
    writeErrorLog(err)
    app.quit()
  }
})

app.on('before-quit', () => {
  mcpManager?.stop()
  reviewWatcher?.unwatchAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !mcpManager?.running) {
    app.quit()
  }
})
