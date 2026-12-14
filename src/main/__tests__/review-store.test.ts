// src/main/__tests__/review-store.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { ReviewStore, InvalidReviewFileError } from '../../shared/review-store'

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'review-store-test-'))
}

describe('ReviewStore', () => {
  let store: ReviewStore
  let repoPath: string

  beforeEach(() => {
    store = new ReviewStore()
    repoPath = makeTmpDir()
    // Simulate a git repo directory
    fs.mkdirSync(path.join(repoPath, '.git'))
  })

  afterEach(() => {
    fs.rmSync(repoPath, { recursive: true, force: true })
  })

  describe('PRs', () => {
    it('creates a PR and lists it', () => {
      const pr = store.createPR(repoPath, {
        title: 'Add auth',
        description: null,
        base_branch: 'main',
        compare_branch: 'feature/auth',
      })
      expect(pr.id).toMatch(/^[0-9a-f-]{36}$/)
      expect(pr.title).toBe('Add auth')
      expect(pr.status).toBe('open')

      const prs = store.listPRs(repoPath)
      expect(prs).toHaveLength(1)
      expect(prs[0].id).toBe(pr.id)
    })

    it('getPR reads from disk', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const fetched = store.getPR(repoPath, pr.id)
      expect(fetched.id).toBe(pr.id)
      expect(fetched.title).toBe('T')
    })

    it('updatePRStatus changes status and updated_at', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const updated = store.updatePRStatus(repoPath, pr.id, 'closed')
      expect(updated.status).toBe('closed')
      expect(updated.updated_at).not.toBe(pr.updated_at)
    })

    it('updatePR changes the base branch', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const updated = store.updatePR(repoPath, pr.id, { base_branch: 'develop' })
      expect(updated.base_branch).toBe('develop')
      expect(store.getPR(repoPath, pr.id).base_branch).toBe('develop')
    })

    it('listPRs returns empty array when .reviews/ is absent', () => {
      expect(store.listPRs(repoPath)).toHaveLength(0)
    })

    it('listPRs silently skips corrupt files', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const indexPath = path.join(repoPath, '.reviews', pr.id, 'index.json')
      fs.writeFileSync(indexPath, 'not json')
      expect(store.listPRs(repoPath)).toHaveLength(0)
    })

    it('createPR sets assignee to null by default', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      expect(pr.assignee).toBeNull()
      expect(pr.assigned_at).toBeNull()
    })

    it('createPR stores the assignee chosen at creation', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
        assignee: 'claude',
      })
      expect(pr.assignee).toBe('claude')
      expect(pr.assigned_at).toBe(pr.created_at)

      const unassigned = store.createPR(repoPath, {
        title: 'U',
        description: null,
        base_branch: 'main',
        compare_branch: 'g',
      })
      expect(unassigned.assignee).toBeNull()
      expect(unassigned.assigned_at).toBeNull()
    })

    it('assignPR sets and clears assignee', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const assigned = store.assignPR(repoPath, pr.id, 'claude')
      expect(assigned.assignee).toBe('claude')
      expect(assigned.assigned_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)

      const cleared = store.assignPR(repoPath, pr.id, null)
      expect(cleared.assignee).toBeNull()
      expect(cleared.assigned_at).toBeNull()
    })

    it('normalises the legacy vscode assignee to copilot on read', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const indexPath = path.join(repoPath, '.reviews', pr.id, 'index.json')
      const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
      raw.assignee = 'vscode'
      raw.assigned_at = pr.created_at
      fs.writeFileSync(indexPath, JSON.stringify(raw))

      expect(store.getPR(repoPath, pr.id).assignee).toBe('copilot')
    })

    it('mergePR sets status to closed and records merged_at', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'feature/x',
      })
      const merged = store.mergePR(repoPath, pr.id)
      expect(merged.status).toBe('closed')
      expect(typeof merged.merged_at).toBe('string')
      expect(merged.merged_at).toBeTruthy()
      // persisted to disk
      const fetched = store.getPR(repoPath, pr.id)
      expect(fetched.status).toBe('closed')
      expect(fetched.merged_at).toBeTruthy()
    })

    it('existing index.json without assignee fields parses correctly', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      // Write a file without the new fields (simulating a pre-migration file)
      const indexPath = path.join(repoPath, '.reviews', pr.id, 'index.json')
      const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
      delete raw.assignee
      delete raw.assigned_at
      fs.writeFileSync(indexPath, JSON.stringify(raw))
      const fetched = store.getPR(repoPath, pr.id)
      expect(fetched.assignee).toBeNull()
      expect(fetched.assigned_at).toBeNull()
    })
  })

  describe('Reviews', () => {
    let prId: string

    beforeEach(() => {
      prId = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      }).id
    })

    it('creates a review and lists it', () => {
      const review = store.createReview(repoPath, prId, { base_sha: 'abc', compare_sha: 'def' })
      expect(review.status).toBe('in_progress')
      expect(review.comments).toHaveLength(0)

      const reviews = store.listReviews(repoPath, prId)
      expect(reviews).toHaveLength(1)
      expect(reviews[0].id).toBe(review.id)
    })

    it('getOrCreateInProgressReview returns existing review on second call', () => {
      const r1 = store.getOrCreateInProgressReview(repoPath, prId, {
        base_sha: 'a',
        compare_sha: 'b',
      })
      const r2 = store.getOrCreateInProgressReview(repoPath, prId, {
        base_sha: 'a',
        compare_sha: 'b',
      })
      expect(r1.id).toBe(r2.id)
    })

    it('submitReview sets status and submitted_at', () => {
      const review = store.createReview(repoPath, prId, { base_sha: 'a', compare_sha: 'b' })
      const submitted = store.submitReview(repoPath, prId, review.id)
      expect(submitted.status).toBe('submitted')
      expect(submitted.submitted_at).not.toBeNull()
    })

    it('reopenReview returns a submitted review to editing', () => {
      const review = store.createReview(repoPath, prId, { base_sha: 'a', compare_sha: 'b' })
      store.submitReview(repoPath, prId, review.id)
      const reopened = store.reopenReview(repoPath, prId, review.id)
      expect(reopened.status).toBe('in_progress')
      expect(reopened.submitted_at).toBeNull()
    })

    it('reopenReview rejects reviews that are not submitted', () => {
      const review = store.createReview(repoPath, prId, { base_sha: 'a', compare_sha: 'b' })
      expect(() => store.reopenReview(repoPath, prId, review.id)).toThrow()
    })

    it('allows multiple review rounds per PR', () => {
      store.createReview(repoPath, prId, { base_sha: 'a', compare_sha: 'b' })
      store.createReview(repoPath, prId, { base_sha: 'c', compare_sha: 'd' })
      expect(store.listReviews(repoPath, prId)).toHaveLength(2)
    })

    describe('fix lifecycle', () => {
      function makeSubmittedReview(): { prId: string; reviewId: string } {
        const pr = store.createPR(repoPath, {
          title: 'T',
          description: null,
          base_branch: 'main',
          compare_branch: 'f',
        })
        const review = store.createReview(repoPath, pr.id, {
          base_sha: 'a'.repeat(40),
          compare_sha: 'b'.repeat(40),
        })
        store.submitReview(repoPath, pr.id, review.id)
        return { prId: pr.id, reviewId: review.id }
      }

      it('new reviews start with fix_started_at null', () => {
        const { prId, reviewId } = makeSubmittedReview()
        expect(store.getReview(repoPath, prId, reviewId).fix_started_at).toBeNull()
      })

      it('startFix stamps the review once and is idempotent', () => {
        const { prId, reviewId } = makeSubmittedReview()
        const first = store.startFix(repoPath, prId, reviewId)
        expect(first.fix_started_at).not.toBeNull()
        const second = store.startFix(repoPath, prId, reviewId)
        expect(second.fix_started_at).toBe(first.fix_started_at)
      })

      it('clearFixStarted returns the review to not-started', () => {
        const { prId, reviewId } = makeSubmittedReview()
        store.startFix(repoPath, prId, reviewId)
        const cleared = store.clearFixStarted(repoPath, prId, reviewId)
        expect(cleared.fix_started_at).toBeNull()
      })

      /**
       * Turns a review file into a genuine legacy write: raw JSON without the
       * fix_started_at key, submitted a minute ago so a later assignment
       * stamp is distinguishable at millisecond resolution.
       */
      function makeLegacyReviewFile(prId: string, reviewId: string): void {
        const reviewPath = path.join(repoPath, '.reviews', prId, 'reviews', `${reviewId}.json`)
        const raw = JSON.parse(fs.readFileSync(reviewPath, 'utf8'))
        raw.submitted_at = new Date(Date.now() - 60_000).toISOString()
        delete raw.fix_started_at
        fs.writeFileSync(reviewPath, JSON.stringify(raw))
      }

      it('migrates a legacy mid-fix review: assignment after submit implies the fix started', () => {
        const { prId, reviewId } = makeSubmittedReview()
        makeLegacyReviewFile(prId, reviewId)

        // Legacy flow: the agent was assigned after the review was submitted
        const pr = store.assignPR(repoPath, prId, 'claude')

        const [migrated] = store.listReviews(repoPath, prId)
        expect(migrated.fix_started_at).toBe(pr.assigned_at)
        // Persisted, not just derived
        expect(store.getReview(repoPath, prId, reviewId).fix_started_at).toBe(pr.assigned_at)
      })

      it('does not migrate a new-model review: the file carries the fix_started_at key', () => {
        const pr = store.createPR(repoPath, {
          title: 'T',
          description: null,
          base_branch: 'main',
          compare_branch: 'f',
          assignee: 'claude',
        })
        const review = store.createReview(repoPath, pr.id, {
          base_sha: 'a'.repeat(40),
          compare_sha: 'b'.repeat(40),
        })
        store.submitReview(repoPath, pr.id, review.id)

        const [fresh] = store.listReviews(repoPath, pr.id)
        expect(fresh.fix_started_at).toBeNull()
      })

      it('changing the assignee after submit does not enter in_fix', () => {
        const { prId, reviewId } = makeSubmittedReview()
        // Backdate the submit so the later assignment stamp is clearly after it
        const reviewPath = path.join(repoPath, '.reviews', prId, 'reviews', `${reviewId}.json`)
        const raw = JSON.parse(fs.readFileSync(reviewPath, 'utf8'))
        raw.submitted_at = new Date(Date.now() - 60_000).toISOString()
        fs.writeFileSync(reviewPath, JSON.stringify(raw))

        store.assignPR(repoPath, prId, 'claude')

        const [review] = store.listReviews(repoPath, prId)
        expect(review.fix_started_at).toBeNull()
      })

      it('startFix rejects reviews that are not submitted', () => {
        const review = store.createReview(repoPath, prId, { base_sha: 'a', compare_sha: 'b' })
        expect(() => store.startFix(repoPath, prId, review.id)).toThrow(
          'Only submitted reviews can start a fix'
        )
      })
    })
  })

  describe('Comments', () => {
    let prId: string
    let reviewId: string

    beforeEach(() => {
      prId = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      }).id
      reviewId = store.createReview(repoPath, prId, { base_sha: 'a', compare_sha: 'b' }).id
    })

    it('adds a comment and assigns sequential ID', () => {
      const updated = store.addComment(repoPath, prId, reviewId, {
        file: 'src/auth.ts',
        start_line: 10,
        end_line: 12,
        side: 'right',
        body: 'Use httpOnly cookie',
        context: [{ line: 10, type: 'added', content: 'res.send(token)' }],
      })
      expect(updated.comments).toHaveLength(1)
      expect(updated.comments[0].id).toBe('RVW-001')
      expect(updated.comments[0].status).toBe('open')
      expect(updated.comments[0].resolution).toBeNull()
    })

    it('assigns sequential IDs for multiple comments', () => {
      store.addComment(repoPath, prId, reviewId, {
        file: 'a.ts',
        start_line: 1,
        end_line: 1,
        side: 'right',
        body: 'c1',
        context: [],
      })
      const updated = store.addComment(repoPath, prId, reviewId, {
        file: 'a.ts',
        start_line: 2,
        end_line: 2,
        side: 'right',
        body: 'c2',
        context: [],
      })
      expect(updated.comments[1].id).toBe('RVW-002')
    })

    it('resolveComment marks as resolved with resolution', () => {
      store.addComment(repoPath, prId, reviewId, {
        file: 'a.ts',
        start_line: 1,
        end_line: 1,
        side: 'right',
        body: 'Fix me',
        context: [],
      })
      const updated = store.resolveComment(repoPath, prId, reviewId, 'RVW-001', 'resolved', {
        comment: 'Fixed by using httpOnly',
        resolved_by: 'claude',
        resolved_at: new Date().toISOString(),
      })
      expect(updated.comments[0].status).toBe('resolved')
      expect(updated.comments[0].resolution?.comment).toBe('Fixed by using httpOnly')
    })

    it('resolveComment supports wont_fix status', () => {
      store.addComment(repoPath, prId, reviewId, {
        file: 'a.ts',
        start_line: 1,
        end_line: 1,
        side: 'right',
        body: 'Fix me',
        context: [],
      })
      const updated = store.resolveComment(repoPath, prId, reviewId, 'RVW-001', 'wont_fix', {
        comment: 'Out of scope for this PR',
        resolved_by: 'claude',
        resolved_at: new Date().toISOString(),
      })
      expect(updated.comments[0].status).toBe('wont_fix')
    })

    it('gives a new comment an ID that no remaining comment uses', () => {
      const add = (body: string) =>
        store.addComment(repoPath, prId, reviewId, {
          file: 'src/a.ts',
          start_line: 1,
          end_line: 1,
          side: 'right',
          body,
          context: [],
        })
      const before = add('one').comments.length
      add('two')
      const first = store.getReview(repoPath, prId, reviewId).comments[0]
      store.deleteComment(repoPath, prId, reviewId, first.id)

      const ids = add('three').comments.map((c) => c.id)

      expect(new Set(ids).size).toBe(ids.length)
      expect(ids.length).toBe(before + 1)
    })

    it('moves comments to a new pin without losing one saved in the meantime', () => {
      const comment = { side: 'right' as const, context: [], start_line: 5, end_line: 7 }
      store.addComment(repoPath, prId, reviewId, { ...comment, file: 'src/a.ts', body: 'one' })
      const [first] = store.getReview(repoPath, prId, reviewId).comments
      store.addComment(repoPath, prId, reviewId, { ...comment, file: 'src/b.ts', body: 'two' })

      store.repinReview(repoPath, prId, reviewId, { base_sha: 'x', compare_sha: 'y' }, [
        { ...first, start_line: 8, end_line: 10 },
      ])

      const review = store.getReview(repoPath, prId, reviewId)
      expect(review).toMatchObject({ base_sha: 'x', compare_sha: 'y' })
      expect(review.comments).toMatchObject([
        { body: 'one', start_line: 8, end_line: 10 },
        { body: 'two', start_line: 5, end_line: 7 },
      ])
    })
  })

  describe('listUnreadable', () => {
    it('names PR and review files that listPRs and listReviews leave out', () => {
      const make = () =>
        store.createPR(repoPath, {
          title: 'T',
          description: null,
          base_branch: 'main',
          compare_branch: 'f',
        })
      const pins = { base_sha: 'a', compare_sha: 'b' }
      const good = make()
      store.createReview(repoPath, good.id, pins)
      const badReview = store.createReview(repoPath, good.id, pins)
      const newer = make()
      const reviewFile = path.join('.reviews', good.id, 'reviews', `${badReview.id}.json`)
      const prFile = path.join('.reviews', newer.id, 'index.json')
      fs.writeFileSync(path.join(repoPath, reviewFile), '{ broken')
      fs.writeFileSync(path.join(repoPath, prFile), JSON.stringify({ ...newer, version: 2 }))

      expect(store.listUnreadable(repoPath).sort()).toEqual([prFile, reviewFile].sort())
    })
  })

  describe('deleteComment', () => {
    let dcPrId: string
    let dcReviewId: string

    beforeEach(() => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const review = store.createReview(repoPath, pr.id, { base_sha: 'a', compare_sha: 'b' })
      dcPrId = pr.id
      dcReviewId = review.id
    })

    it('removes the comment from the review', () => {
      store.addComment(repoPath, dcPrId, dcReviewId, {
        file: 'src/a.ts',
        start_line: 1,
        end_line: 1,
        side: 'right',
        body: 'Fix this',
        context: [],
      })
      const commentId = store.getReview(repoPath, dcPrId, dcReviewId).comments[0].id
      const updated = store.deleteComment(repoPath, dcPrId, dcReviewId, commentId)
      expect(updated.comments).toHaveLength(0)
    })

    it('persists deletion to disk', () => {
      store.addComment(repoPath, dcPrId, dcReviewId, {
        file: 'src/a.ts',
        start_line: 1,
        end_line: 1,
        side: 'right',
        body: 'Fix this',
        context: [],
      })
      const commentId = store.getReview(repoPath, dcPrId, dcReviewId).comments[0].id
      store.deleteComment(repoPath, dcPrId, dcReviewId, commentId)
      expect(store.getReview(repoPath, dcPrId, dcReviewId).comments).toHaveLength(0)
    })

    it('throws if comment does not exist', () => {
      expect(() => store.deleteComment(repoPath, dcPrId, dcReviewId, 'RVW-999')).toThrow(
        'Comment not found'
      )
    })
  })

  describe('InvalidReviewFileError', () => {
    it('getPR throws InvalidReviewFileError for corrupt file', () => {
      const pr = store.createPR(repoPath, {
        title: 'T',
        description: null,
        base_branch: 'main',
        compare_branch: 'f',
      })
      const indexPath = path.join(repoPath, '.reviews', pr.id, 'index.json')
      fs.writeFileSync(indexPath, '{"version":1,"id":"not-a-uuid"}')
      expect(() => store.getPR(repoPath, pr.id)).toThrow(InvalidReviewFileError)
    })
  })
})
