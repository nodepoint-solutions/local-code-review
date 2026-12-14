// src/main/__tests__/review-watcher.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { ReviewWatcher } from '../review-watcher'
import { ReviewStore } from '../../shared/review-store'

const settle = (ms = 400): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('ReviewWatcher', () => {
  let base: string
  let watcher: ReviewWatcher

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-watcher-'))
  })

  afterEach(() => {
    watcher.unwatchAll()
    fs.chmodSync(base, 0o755)
    fs.rmSync(base, { recursive: true, force: true })
  })

  it('skips a repository that no longer exists, without creating its folder', () => {
    watcher = new ReviewWatcher()
    const missing = path.join(base, 'gone')

    expect(() => watcher.watch(missing, vi.fn())).not.toThrow()

    expect(fs.existsSync(missing)).toBe(false)
  })

  it('reports a repository it cannot write to, rather than throwing', () => {
    const onError = vi.fn()
    watcher = new ReviewWatcher({ onError })
    const repo = path.join(base, 'repo')
    fs.mkdirSync(repo)
    fs.chmodSync(repo, 0o555)

    expect(() => watcher.watch(repo, vi.fn())).not.toThrow()

    expect(onError).toHaveBeenCalledTimes(1)
    fs.chmodSync(repo, 0o755)
  })

  it('watches a repository that comes back after it was missing', async () => {
    watcher = new ReviewWatcher()
    const repo = path.join(base, 'repo')
    const onChange = vi.fn()
    watcher.watch(repo, onChange)
    fs.mkdirSync(repo)

    watcher.watch(repo, onChange)
    await settle()
    onChange.mockClear()
    new ReviewStore().createPR(repo, {
      title: 't',
      description: null,
      base_branch: 'main',
      compare_branch: 'feature',
    })

    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(repo), { timeout: 3000 })
  })

  // Linux has no recursive watch in the Node version that Electron embeds
  const modes = process.platform === 'linux' ? [false] : [true, false]
  describe.each(modes.map((recursive) => ({ recursive })))('with %o', ({ recursive }) => {
    it('reports a new PR, and a later change to a review inside it', async () => {
      watcher = new ReviewWatcher({ recursive })
      const store = new ReviewStore()
      const onChange = vi.fn()
      watcher.watch(base, onChange)
      // macOS can drop events from the moment a watch starts
      await settle()

      const pr = store.createPR(base, {
        title: 't',
        description: null,
        base_branch: 'main',
        compare_branch: 'feature',
      })
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 3000 })
      await settle()

      onChange.mockClear()
      const review = store.createReview(base, pr.id, { base_sha: 'a', compare_sha: 'b' })
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 3000 })
      await settle()

      onChange.mockClear()
      store.submitReview(base, pr.id, review.id)
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 3000 })
    })
  })
})
