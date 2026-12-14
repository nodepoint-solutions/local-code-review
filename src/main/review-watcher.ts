// src/main/review-watcher.ts
import fs from 'fs'
import path from 'path'

type ChangeCallback = (repoPath: string) => void

interface Closable {
  close: () => void
}

interface Options {
  /**
   * Whether one watcher can cover a whole folder tree. Linux has no such
   * watch in the Node version that Electron embeds, so each folder gets its
   * own watcher there.
   */
  recursive?: boolean
  onError?: (err: unknown) => void
}

export class ReviewWatcher {
  private watchers = new Map<string, Closable>()
  private reported = new Set<string>()
  private recursive: boolean
  private onError: (err: unknown) => void

  constructor({ recursive = process.platform !== 'linux', onError = () => {} }: Options = {}) {
    this.recursive = recursive
    this.onError = onError
  }

  /**
   * Starts to watch a repository. Safe to call again at any time: a repository
   * that could not be watched, such as one on a disk that was not mounted, is
   * picked up by a later call. Never throws, so that one bad repository does
   * not affect the others.
   */
  watch(repoPath: string, onChange: ChangeCallback): void {
    if (this.watchers.has(repoPath) || !fs.existsSync(repoPath)) return

    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const notify = (): void => {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => onChange(repoPath), 150)
    }
    const stop = (): void => this.unwatch(repoPath)

    try {
      const reviewsDir = path.join(repoPath, '.reviews')
      fs.mkdirSync(reviewsDir, { recursive: true })
      const watcher = this.recursive
        ? fs.watch(reviewsDir, { recursive: true }, notify).on('error', stop)
        : watchEachFolder(reviewsDir, notify, stop)
      this.watchers.set(repoPath, watcher)
      this.reported.delete(repoPath)
    } catch (err) {
      if (this.reported.has(repoPath)) return
      this.reported.add(repoPath)
      this.onError(err)
    }
  }

  unwatch(repoPath: string): void {
    this.watchers.get(repoPath)?.close()
    this.watchers.delete(repoPath)
  }

  unwatchAll(): void {
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }
}

/**
 * Covers the `.reviews` tree with one watcher per folder. The tree has a fixed
 * shape (.reviews/<pr>/reviews), and the set of watchers follows it as PRs are
 * added and deleted.
 */
function watchEachFolder(root: string, onEvent: () => void, onRootError: () => void): Closable {
  const watchers = new Map<string, fs.FSWatcher>()

  function drop(dir: string): void {
    watchers.get(dir)?.close()
    watchers.delete(dir)
  }

  function add(dir: string): void {
    if (watchers.has(dir)) return
    const watcher = fs.watch(dir, () => {
      sync()
      onEvent()
    })
    watcher.on('error', () => (dir === root ? onRootError() : drop(dir)))
    watchers.set(dir, watcher)
  }

  function sync(): void {
    const folders = new Set(listFolders(root))
    for (const dir of [...watchers.keys()]) {
      if (dir !== root && !folders.has(dir)) drop(dir)
    }
    for (const dir of folders) {
      try {
        add(dir)
      } catch {
        // Deleted since it was listed. The next event lists the folders again.
      }
    }
  }

  add(root)
  sync()
  return {
    close: () => {
      for (const watcher of watchers.values()) watcher.close()
      watchers.clear()
    },
  }
}

function listFolders(root: string): string[] {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => [path.join(root, entry.name), path.join(root, entry.name, 'reviews')])
      .filter((dir) => fs.existsSync(dir))
  } catch {
    return []
  }
}
