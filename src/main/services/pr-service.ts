// src/main/services/pr-service.ts
//
// PR read-model assembly, extracted from the IPC layer so the behaviour is
// testable against a real git fixture and an on-disk review store. The IPC
// handlers stay thin: guard, delegate, map errors.
import { resolveSha, fetchOrigin, isMergedIntoRemote, isAncestor } from '../git/branches'
import { getDiff } from '../git/diff-parser'
import { listCommits, buildReviewCommitCounts, countCommitsBetween } from '../git/commits'
import { placeComments, showsSameDiff, type Pin } from '../git/comment-anchors'
import type { ReviewStore, ReviewFile, PRFile } from '../../shared/review-store'
import type { Commit, ParsedFile, PrChanges, PrDetail, PrHeads } from '../../shared/types'

const fetchCache = new Map<string, number>()
const FETCH_TTL_MS = 30_000

/**
 * Commits on the PR's branch range. Branch refs rather than review SHAs, so
 * the list works before any review exists and keeps showing fix commits
 * pushed after submission.
 */
export async function listPrCommits(
  store: ReviewStore,
  repoPath: string,
  prId: string
): Promise<Commit[]> {
  const pr = store.getPR(repoPath, prId)
  try {
    return await listCommits(repoPath, pr.base_branch, pr.compare_branch)
  } catch {
    // Compare branch deleted post-merge — fall back to the remote ref
    return await listCommits(repoPath, pr.base_branch, `origin/${pr.compare_branch}`)
  }
}

/**
 * The active review as it applies to the current diff. `moved` says whether
 * that diff differs from the one the comments were made on.
 *
 * An in-progress review is pinned to the new commits, with its comments at
 * their new positions. A submitted review stays on disk as it was submitted:
 * it is the record of what was reviewed, and the agent works from it.
 */
async function bringReviewUpToDate(
  store: ReviewStore,
  repoPath: string,
  prId: string,
  review: ReviewFile,
  pin: Pin,
  diff: ParsedFile[]
): Promise<{ review: ReviewFile; moved: boolean }> {
  if (await showsSameDiff(repoPath, review, pin)) return { review, moved: false }
  const comments = await placeComments(repoPath, review, pin, diff)
  if (review.status !== 'in_progress') return { review: { ...review, comments }, moved: true }
  return { review: store.repinReview(repoPath, prId, review.id, pin, comments), moved: true }
}

/**
 * The SHA of the PR's compare branch. The local branch comes first, then the
 * remote branch, then the newest review's pinned SHA, so that a PR whose
 * branch was deleted everywhere after a merge can still be opened.
 */
async function resolveCompareSha(
  store: ReviewStore,
  repoPath: string,
  pr: PRFile
): Promise<string> {
  try {
    return await resolveBranchSha(repoPath, pr.compare_branch)
  } catch (localError) {
    const pinned = store.listReviews(repoPath, pr.id)[0]?.compare_sha
    if (pinned === undefined) throw localError
    // git may have pruned the commit once no branch or reflog kept it.
    return await resolveSha(repoPath, `${pinned}^{commit}`).catch(() => {
      throw localError
    })
  }
}

/**
 * The SHA of a branch: the local branch, then the remote branch. Throws the
 * local error when neither exists.
 */
async function resolveBranchSha(repoPath: string, branch: string): Promise<string> {
  try {
    return await resolveSha(repoPath, branch)
  } catch (localError) {
    return await resolveSha(repoPath, `origin/${branch}`).catch(() => {
      throw localError
    })
  }
}

/** Marks an open PR as merged once its compare SHA is in the remote base. */
async function closeIfMerged(
  store: ReviewStore,
  repoPath: string,
  pr: PRFile,
  compareSha: string
): Promise<PRFile> {
  if (pr.status !== 'open') return pr
  if (!(await isMergedIntoRemote(repoPath, compareSha, pr.base_branch))) return pr
  return store.mergePR(repoPath, pr.id)
}

/** Full PR detail: fresh diff, active review, staleness, history, commit counts. */
export async function getPrDetail(
  store: ReviewStore,
  repoPath: string,
  prId: string
): Promise<PrDetail> {
  let pr = store.getPR(repoPath, prId)

  // Fetch origin for open PRs so remote refs are available for merge detection
  // and as a fallback if the local compare branch has been deleted post-merge
  if (pr.status === 'open') {
    const lastFetch = fetchCache.get(repoPath) ?? 0
    if (Date.now() - lastFetch > FETCH_TTL_MS) {
      await fetchOrigin(repoPath)
      fetchCache.set(repoPath, Date.now())
    }
  }

  const currentBaseSha = await resolveSha(repoPath, pr.base_branch)
  const currentCompareSha = await resolveCompareSha(store, repoPath, pr)

  pr = await closeIfMerged(store, repoPath, pr, currentCompareSha)

  const reviews = store.listReviews(repoPath, prId)
  // Use an in-progress or submitted review as the active review.
  const review =
    store.getInProgressReview(repoPath, prId) ??
    reviews.find((r) => r.status === 'submitted') ??
    null

  // Always diff against current branch HEADs so the view shows latest code
  const diff = await getDiff(repoPath, currentBaseSha, currentCompareSha)

  let activeReview = review
  let isStale = false
  if (review !== null) {
    const pin = { base_sha: currentBaseSha, compare_sha: currentCompareSha }
    const current = await bringReviewUpToDate(store, repoPath, prId, review, pin, diff)
    activeReview = current.review
    isStale = current.moved

    // Auto-complete a submitted review once every comment is resolved/wont_fix.
    // An outdated comment counts too: the code under it changed, which does
    // not show that the comment was addressed.
    const { status, comments } = activeReview
    if (
      status === 'submitted' &&
      comments.length > 0 &&
      comments.every((c) => c.status !== 'open')
    ) {
      store.completeReview(repoPath, prId, activeReview.id)
      activeReview = null
    }
  }

  const allReviews = store.listReviews(repoPath, prId).slice().reverse()
  const reviewCommitCounts = await buildReviewCommitCounts(repoPath, allReviews, currentCompareSha)
  return {
    pr,
    diff,
    review: activeReview,
    reviews: allReviews,
    reviewCommitCounts,
    isStale,
    baseSha: currentBaseSha,
    compareSha: currentCompareSha,
  }
}

/** Refresh: re-diff, place the comments again, and report staleness for the active review. */
export async function refreshPrDetail(
  store: ReviewStore,
  repoPath: string,
  prId: string
): Promise<PrDetail> {
  let pr = store.getPR(repoPath, prId)
  const baseSha = await resolveSha(repoPath, pr.base_branch)
  const compareSha = await resolveCompareSha(store, repoPath, pr)
  pr = await closeIfMerged(store, repoPath, pr, compareSha)

  const reviews = store.listReviews(repoPath, prId)
  const inProgress = store.getInProgressReview(repoPath, prId)

  const diff = await getDiff(repoPath, baseSha, compareSha)
  const activeReview = inProgress ?? reviews.find((r) => r.status === 'submitted') ?? null

  const pin = { base_sha: baseSha, compare_sha: compareSha }
  const current =
    activeReview && (await bringReviewUpToDate(store, repoPath, prId, activeReview, pin, diff))

  const freshReview = current?.review ?? null
  const allReviews = store.listReviews(repoPath, prId).slice().reverse()
  const counts = await buildReviewCommitCounts(repoPath, allReviews, compareSha)
  const isStale = current !== null && current.moved && current.review.status !== 'in_progress'
  return {
    pr,
    diff,
    review: freshReview,
    reviews: allReviews,
    reviewCommitCounts: counts,
    isStale,
    baseSha,
    compareSha,
  }
}

/**
 * How the PR's branches moved since `loaded`, or null when neither moved.
 * Reads local refs only, so that a check every few seconds stays cheap. Branch
 * refs only, so that a PR whose branch is gone reports an error rather than a
 * comparison with an older review's SHA.
 */
export async function getPrChanges(
  store: ReviewStore,
  repoPath: string,
  prId: string,
  loaded: PrHeads
): Promise<PrChanges | null> {
  const pr = store.getPR(repoPath, prId)
  const baseSha = await resolveSha(repoPath, pr.base_branch)
  const compareSha = await resolveBranchSha(repoPath, pr.compare_branch)

  let newCommits = 0
  let rewritten = false
  if (compareSha !== loaded.compareSha) {
    if (await isAncestor(repoPath, loaded.compareSha, compareSha)) {
      newCommits = await countCommitsBetween(repoPath, loaded.compareSha, compareSha)
    } else {
      rewritten = true
    }
  }
  const baseMoved = baseSha !== loaded.baseSha
  if (newCommits === 0 && !rewritten && !baseMoved) return null
  return { newCommits, rewritten, baseMoved }
}
