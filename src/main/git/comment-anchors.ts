// src/main/git/comment-anchors.ts
//
// A comment records line numbers of the diff that was reviewed. When a branch
// moves, git's own history says where each reviewed line is now, so a comment
// follows its code rather than staying at a number that means something else.
import { getDiff, diffCommits, findMergeBase } from './diff-parser'
import { extractContext } from '../../shared/diff-utils'
import type { ParsedFile, ParsedLine } from '../../shared/types'
import type { ReviewComment, ReviewFile } from '../../shared/review-store'

export interface Pin {
  base_sha: string
  compare_sha: string
}

/** What a comment's position depends on: the files on each side of a diff. */
interface Movement {
  reviewed: ParsedFile[]
  current: ParsedFile[]
  /** Changes between the two versions of the base side */
  base: ParsedFile[]
  /** Changes between the two versions of the compare side */
  compare: ParsedFile[]
}

/**
 * Whether two pins show the same diff. The base side counts only through the
 * merge base, so commits made on the base branch alone change nothing.
 */
export async function showsSameDiff(repoPath: string, a: Pin, b: Pin): Promise<boolean> {
  if (a.compare_sha !== b.compare_sha) return false
  if (a.base_sha === b.base_sha) return true
  try {
    return (await diffStart(repoPath, a)) === (await diffStart(repoPath, b))
  } catch {
    return false
  }
}

/**
 * Returns the review's comments placed on `currentDiff`, the diff at `pin`.
 * A comment whose lines are all gone is marked stale and keeps its recorded
 * position. One that is stale already stays so, because its recorded position
 * belongs to an earlier diff than the review's pin.
 */
export async function placeComments(
  repoPath: string,
  review: ReviewFile,
  pin: Pin,
  currentDiff: ParsedFile[]
): Promise<ReviewComment[]> {
  if (review.comments.every((c) => c.is_stale)) return review.comments
  let movement: Movement
  try {
    const [oldStart, newStart] = [await diffStart(repoPath, review), await diffStart(repoPath, pin)]
    movement = {
      reviewed: await getDiff(repoPath, review.base_sha, review.compare_sha),
      current: currentDiff,
      base: await diffCommits(repoPath, oldStart, newStart),
      compare: await diffCommits(repoPath, review.compare_sha, pin.compare_sha),
    }
  } catch {
    // The reviewed commits are gone, for example after a rebase and a prune
    return review.comments.map((c) => ({ ...c, is_stale: true }))
  }
  return review.comments.map((c) =>
    c.is_stale ? c : (placeComment(c, movement) ?? { ...c, is_stale: true })
  )
}

async function diffStart(repoPath: string, pin: Pin): Promise<string> {
  return (await findMergeBase(repoPath, pin.base_sha, pin.compare_sha)) ?? pin.base_sha
}

function placeComment(comment: ReviewComment, movement: Movement): ReviewComment | null {
  const reviewed = movement.reviewed.find((f) => f.newPath === comment.file)
  if (!reviewed || !matchesRecordedCode(comment, reviewed)) return null

  const movedTo = movement.compare.find((f) => f.oldPath === comment.file)?.newPath
  const file = movement.current.find((f) => f.newPath === (movedTo ?? comment.file))
  if (!file) return null

  const placed = reviewed.lines
    .filter((l) => l.diffLineNumber >= comment.start_line && l.diffLineNumber <= comment.end_line)
    .flatMap((l) => findLine(l, reviewed, file, movement) ?? [])
    .map((l) => l.diffLineNumber)
  if (placed.length === 0) return null

  const [start, end] = [Math.min(...placed), Math.max(...placed)]
  return {
    ...comment,
    file: file.newPath,
    start_line: start,
    end_line: end,
    context: extractContext(file.lines, start, end).map(({ diffLineNumber, type, content }) => ({
      line: diffLineNumber,
      type,
      content,
    })),
  }
}

/**
 * Compares the code saved with the comment against the reviewed diff, so that
 * a comment whose numbers came from a different diff is not placed on
 * unrelated code.
 */
function matchesRecordedCode(comment: ReviewComment, reviewed: ParsedFile): boolean {
  return comment.context
    .filter((c) => c.line >= comment.start_line && c.line <= comment.end_line)
    .every((c) =>
      reviewed.lines.some((l) => l.diffLineNumber === c.line && l.content === c.content)
    )
}

/** Finds where one reviewed line is in the current diff of `file`. */
function findLine(
  line: ParsedLine,
  reviewed: ParsedFile,
  file: ParsedFile,
  { base, compare }: Movement
): ParsedLine | undefined {
  if (line.newLineNumber !== null) {
    const changes = compare.find((f) => f.oldPath === reviewed.newPath)
    const moved = moveLineNumber(line.newLineNumber, changes)
    return moved === null ? undefined : file.lines.find((l) => l.newLineNumber === moved)
  }
  if (line.oldLineNumber !== null) {
    const changes = base.find((f) => f.oldPath === reviewed.oldPath)
    const moved = moveLineNumber(line.oldLineNumber, changes)
    return moved === null ? undefined : file.lines.find((l) => l.oldLineNumber === moved)
  }
  return undefined
}

/** The number of an old line after `changes`, or null when it was removed. */
function moveLineNumber(oldLine: number, changes: ParsedFile | undefined): number | null {
  let shift = 0
  for (const line of changes?.lines ?? []) {
    if (line.type === 'hunk-header') {
      const hunkStart = parseInt(line.content.slice('@@ -'.length), 10)
      if (hunkStart > oldLine) break
    } else if (line.oldLineNumber === oldLine && line.type !== 'added') {
      return line.newLineNumber
    } else if (line.type === 'added') {
      shift++
    } else if (line.type === 'removed') {
      shift--
    }
  }
  return oldLine + shift
}
