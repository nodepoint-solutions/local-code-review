// src/main/__tests__/pr-service.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ReviewStore } from '../../shared/review-store'
import { getPrDetail, refreshPrDetail, listPrCommits, getPrChanges } from '../services/pr-service'
import {
  makeGitRepo,
  advanceFeatureBranch,
  shaOf,
  git,
  type GitFixture,
} from './helpers/git-fixture'

const NEVER_A_DIFF_LINE = 999

describe('pr-service', () => {
  let fixture: GitFixture
  let repoPath: string
  let store: ReviewStore
  let prId: string

  beforeEach(() => {
    fixture = makeGitRepo()
    repoPath = fixture.repoPath
    store = new ReviewStore()
    prId = store.createPR(repoPath, {
      title: 'Change output',
      description: null,
      base_branch: 'main',
      compare_branch: 'feature/change',
    }).id
  })

  afterEach(() => {
    fixture.cleanup()
  })

  function createPinnedReview(): string {
    return store.createReview(repoPath, prId, {
      base_sha: shaOf(repoPath, 'main'),
      compare_sha: shaOf(repoPath, 'feature/change'),
    }).id
  }

  function addComment(reviewId: string, endLine: number): string {
    const review = store.addComment(repoPath, prId, reviewId, {
      file: 'app.js',
      start_line: endLine,
      end_line: endLine,
      side: 'right',
      body: 'note',
      context: [],
    })
    return review.comments[review.comments.length - 1].id
  }

  describe('listPrCommits', () => {
    it('lists the branch commits before any review exists', async () => {
      const commits = await listPrCommits(store, repoPath, prId)
      expect(commits.map((c) => c.subject)).toEqual([
        'feat: add extra module',
        'feat: change output',
      ])
    })

    it('keeps showing commits pushed after a review was pinned', async () => {
      createPinnedReview()
      advanceFeatureBranch(repoPath)
      const commits = await listPrCommits(store, repoPath, prId)
      expect(commits).toHaveLength(3)
      expect(commits[0].subject).toBe('chore: move the branch forward')
    })
  })

  function deleteFeatureBranch(): void {
    git(repoPath, 'branch', '-q', '-D', 'feature/change')
  }

  describe('getPrDetail', () => {
    it('records the SHAs the diff was built from', async () => {
      const detail = await getPrDetail(store, repoPath, prId)
      expect(detail.baseSha).toBe(shaOf(repoPath, 'main'))
      expect(detail.compareSha).toBe(shaOf(repoPath, 'feature/change'))
    })

    it('reports the missing branch when the reviewed commit no longer exists', async () => {
      store.createReview(repoPath, prId, {
        base_sha: shaOf(repoPath, 'main'),
        compare_sha: 'f'.repeat(40),
      })
      deleteFeatureBranch()

      await expect(getPrDetail(store, repoPath, prId)).rejects.toThrow(/feature\/change/)
    })

    it('opens a PR whose branch is gone, using the newest review', async () => {
      createPinnedReview()
      deleteFeatureBranch()

      const detail = await getPrDetail(store, repoPath, prId)

      expect(detail.diff.map((f) => f.newPath)).toEqual(['app.js', 'extra.js'])
    })

    it('returns a fresh diff and no staleness for a PR without reviews', async () => {
      const detail = await getPrDetail(store, repoPath, prId)
      expect(detail.isStale).toBe(false)
      expect(detail.review).toBeNull()
      expect(detail.diff.length).toBeGreaterThan(0)
      expect(detail.pr.id).toBe(prId)
    })

    it('re-pins an in-progress review and reports staleness when the branch moves', async () => {
      const reviewId = createPinnedReview()
      addComment(reviewId, NEVER_A_DIFF_LINE)
      advanceFeatureBranch(repoPath)

      const detail = await getPrDetail(store, repoPath, prId)

      expect(detail.isStale).toBe(true)
      const review = store.getReview(repoPath, prId, reviewId)
      expect(review.compare_sha).toBe(shaOf(repoPath, 'feature/change'))
      expect(review.comments[0].is_stale).toBe(true)
    })

    it('flags stale comments on a submitted review but keeps its pinned SHAs', async () => {
      const reviewId = createPinnedReview()
      addComment(reviewId, NEVER_A_DIFF_LINE)
      store.submitReview(repoPath, prId, reviewId)
      const pinnedSha = shaOf(repoPath, 'feature/change')
      advanceFeatureBranch(repoPath)

      const detail = await getPrDetail(store, repoPath, prId)

      expect(detail.isStale).toBe(true)
      const review = store.getReview(repoPath, prId, reviewId)
      expect(review.compare_sha).toBe(pinnedSha)
      expect(detail.review!.comments[0].is_stale).toBe(true)
    })

    it('auto-completes a submitted review once every comment is addressed', async () => {
      const reviewId = createPinnedReview()
      const commentId = addComment(reviewId, 2)
      store.submitReview(repoPath, prId, reviewId)
      store.assignPR(repoPath, prId, 'claude')
      store.startFix(repoPath, prId, reviewId)
      store.resolveComment(repoPath, prId, reviewId, commentId, 'resolved', {
        comment: 'done',
        resolved_by: 'agent',
        resolved_at: new Date().toISOString(),
      })

      const detail = await getPrDetail(store, repoPath, prId)

      expect(detail.review).toBeNull()
      expect(detail.pr.assignee).toBe('claude')
      expect(store.getReview(repoPath, prId, reviewId).status).toBe('complete')
    })
  })

  describe('refreshPrDetail', () => {
    it('closes a PR whose branch was merged into the remote base', async () => {
      git(repoPath, 'update-ref', 'refs/remotes/origin/main', 'feature/change')
      const detail = await refreshPrDetail(store, repoPath, prId)
      expect(detail.pr.status).toBe('closed')
      expect(detail.pr.merged_at).not.toBeNull()
    })

    it('records the SHAs the diff was built from', async () => {
      advanceFeatureBranch(repoPath)
      const detail = await refreshPrDetail(store, repoPath, prId)
      expect(detail.baseSha).toBe(shaOf(repoPath, 'main'))
      expect(detail.compareSha).toBe(shaOf(repoPath, 'feature/change'))
    })

    it('refreshes a PR whose branch is gone, using the newest review', async () => {
      createPinnedReview()
      deleteFeatureBranch()

      const detail = await refreshPrDetail(store, repoPath, prId)

      expect(detail.diff.map((f) => f.newPath)).toEqual(['app.js', 'extra.js'])
    })

    it('reports staleness and flags comments for a submitted review', async () => {
      const reviewId = createPinnedReview()
      addComment(reviewId, NEVER_A_DIFF_LINE)
      store.submitReview(repoPath, prId, reviewId)
      advanceFeatureBranch(repoPath)

      const detail = await refreshPrDetail(store, repoPath, prId)

      expect(detail.isStale).toBe(true)
      expect(detail.review!.comments[0].is_stale).toBe(true)
    })

    it('re-pins an in-progress review and reports it as current', async () => {
      const reviewId = createPinnedReview()
      advanceFeatureBranch(repoPath)

      const detail = await refreshPrDetail(store, repoPath, prId)

      expect(detail.isStale).toBe(false)
      expect(store.getReview(repoPath, prId, reviewId).compare_sha).toBe(
        shaOf(repoPath, 'feature/change')
      )
    })
  })

  describe('getPrChanges', () => {
    function loadedHeads(): { baseSha: string; compareSha: string } {
      return { baseSha: shaOf(repoPath, 'main'), compareSha: shaOf(repoPath, 'feature/change') }
    }

    it('returns null when neither branch moved', async () => {
      expect(await getPrChanges(store, repoPath, prId, loadedHeads())).toBeNull()
    })

    it('counts commits added to the compare branch', async () => {
      const loaded = loadedHeads()
      advanceFeatureBranch(repoPath)
      expect(await getPrChanges(store, repoPath, prId, loaded)).toEqual({
        newCommits: 1,
        rewritten: false,
        baseMoved: false,
      })
    })

    it('reports a rewritten branch', async () => {
      const loaded = loadedHeads()
      git(repoPath, 'switch', '-q', 'feature/change')
      git(repoPath, 'commit', '-q', '--amend', '-m', 'feat: add extra module (amended)')
      git(repoPath, 'switch', '-q', 'main')
      expect(await getPrChanges(store, repoPath, prId, loaded)).toEqual({
        newCommits: 0,
        rewritten: true,
        baseMoved: false,
      })
    })

    it('reports a branch reset to an earlier commit as rewritten', async () => {
      const loaded = loadedHeads()
      git(repoPath, 'branch', '-f', 'feature/change', 'feature/change~1')
      expect(await getPrChanges(store, repoPath, prId, loaded)).toEqual({
        newCommits: 0,
        rewritten: true,
        baseMoved: false,
      })
    })

    it('reports a loaded SHA that no longer exists as rewritten', async () => {
      const loaded = { ...loadedHeads(), compareSha: '0'.repeat(40) }
      expect(await getPrChanges(store, repoPath, prId, loaded)).toEqual({
        newCommits: 0,
        rewritten: true,
        baseMoved: false,
      })
    })

    it('fails rather than compare a pinned review SHA once the branch is gone', async () => {
      store.createReview(repoPath, prId, {
        base_sha: shaOf(repoPath, 'main'),
        compare_sha: shaOf(repoPath, 'feature/change~1'),
      })
      const loaded = loadedHeads()
      deleteFeatureBranch()
      await expect(getPrChanges(store, repoPath, prId, loaded)).rejects.toThrow()
    })

    it('reports a moved base branch', async () => {
      const loaded = loadedHeads()
      git(repoPath, 'commit', '-q', '--allow-empty', '-m', 'chore: move main forward')
      expect(await getPrChanges(store, repoPath, prId, loaded)).toEqual({
        newCommits: 0,
        rewritten: false,
        baseMoved: true,
      })
    })
  })
})
