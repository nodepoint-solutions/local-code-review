// src/main/__tests__/mcp-fix-session.test.ts
//
// A fix session must land its commits on the PR's compare branch, whether that
// branch is checked out in the main checkout or in a linked worktree.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { callTool, buildTools } from '../../mcp-server/tools'
import { ReviewStore } from '../../shared/review-store'
import type { SocketClient } from '../../mcp-server/socket-client'
import { git, makeGitRepo, shaOf } from './helpers/git-fixture'

const COMPARE = 'feature/change'
const store = new ReviewStore()

let repoPath: string
let worktreeRoot: string
let worktreePath: string
let cleanup: () => void
let socket: SocketClient
let prId: string
let reviewId: string
let reviewedSha: string

beforeEach(() => {
  const fixture = makeGitRepo()
  repoPath = fixture.repoPath
  cleanup = fixture.cleanup
  // Git reports resolved paths, and macOS links its temp directory
  worktreeRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-fix-worktree-')))
  worktreePath = path.join(worktreeRoot, 'linked')
  socket = { emit: vi.fn() } as unknown as SocketClient
  reviewedSha = shaOf(repoPath, COMPARE)
  prId = store.createPR(repoPath, {
    title: 'T',
    description: null,
    base_branch: 'main',
    compare_branch: COMPARE,
    assignee: 'claude',
  }).id
  reviewId = store.createReview(repoPath, prId, {
    base_sha: shaOf(repoPath, 'main'),
    compare_sha: reviewedSha,
  }).id
  for (const body of ['first', 'second']) {
    store.addComment(repoPath, prId, reviewId, {
      file: 'app.js',
      start_line: 1,
      end_line: 1,
      side: 'right',
      body,
      context: [],
    })
  }
  store.submitReview(repoPath, prId, reviewId)
  store.startFix(repoPath, prId, reviewId)
})

afterEach(() => {
  cleanup()
  fs.rmSync(worktreeRoot, { recursive: true, force: true })
})

function call(name: string, extra: Record<string, string> = {}) {
  const args = { repo_path: repoPath, pr_id: prId, review_id: reviewId, ...extra }
  return callTool(name, args, socket, 'Claude Code')
}

function json(result: { content: { text: string }[] }): Record<string, unknown> {
  return JSON.parse(result.content[0].text)
}

function commitIn(dir: string, message = 'fix: address comment'): string {
  git(dir, 'commit', '-q', '--allow-empty', '-m', message)
  return shaOf(dir, 'HEAD')
}

function resolve(commitSha?: string) {
  return call('mark_resolved', {
    comment_id: 'RVW-001',
    resolution_comment: 'Fixed app.js',
    ...(commitSha === undefined ? {} : { commit_sha: commitSha }),
  })
}

function commentStatus(): string {
  return store.getReview(repoPath, prId, reviewId).comments[0].status
}

async function expectRefused(commitSha: string | undefined, reason: string): Promise<void> {
  const result = await resolve(commitSha)
  expect(result.isError).toBe(true)
  expect(result.content[0].text).toContain(reason)
  expect(commentStatus()).toBe('open')
  expect(socket.emit).not.toHaveBeenCalled()
}

describe('get_open_issues', () => {
  it('names the main checkout when the compare branch is checked out there', async () => {
    git(repoPath, 'switch', '-q', COMPARE)

    const data = json(await call('get_open_issues'))

    expect(data.compare_branch).toBe(COMPARE)
    expect(data.work_tree).toBe(fs.realpathSync(repoPath))
    expect(data.instructions).toContain(fs.realpathSync(repoPath))
    expect(data.open_issues).toHaveLength(2)
  })

  it('names the linked worktree that has the compare branch checked out', async () => {
    git(repoPath, 'worktree', 'add', '-q', worktreePath, COMPARE)

    expect(json(await call('get_open_issues')).work_tree).toBe(worktreePath)
  })

  it('refuses when a branch stacked on the compare branch is checked out', async () => {
    git(repoPath, 'switch', '-qc', 'feature/stacked', COMPARE)

    const result = await call('get_open_issues')

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain(`${COMPARE} is not checked out`)
  })

  it('refuses a detached HEAD at the compare branch tip', async () => {
    git(repoPath, 'switch', '-q', '--detach', COMPARE)

    expect((await call('get_open_issues')).isError).toBe(true)
  })

  it('refuses when the worktree folder was deleted by hand', async () => {
    git(repoPath, 'worktree', 'add', '-q', worktreePath, COMPARE)
    fs.rmSync(worktreePath, { recursive: true })

    const result = await call('get_open_issues')

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('git worktree prune')
  })

  it('needs no checkout when there is nothing left to fix', async () => {
    for (const comment_id of ['RVW-001', 'RVW-002']) {
      await call('mark_wont_fix', { comment_id, resolution_comment: 'Intended' })
    }

    const result = await call('get_open_issues')

    expect(result.isError).toBeUndefined()
    expect(json(result).open_issues).toEqual([])
  })
})

describe('mark_resolved', () => {
  it('advertises commit_sha as required', () => {
    const tool = buildTools().find((t) => t.name === 'mark_resolved')
    expect(tool!.inputSchema.required).toContain('commit_sha')
  })

  it('accepts a new commit on the compare branch', async () => {
    git(repoPath, 'switch', '-q', COMPARE)

    const result = await resolve(commitIn(repoPath))

    expect(result.isError).toBeUndefined()
    expect(commentStatus()).toBe('resolved')
  })

  it('accepts an abbreviated SHA', async () => {
    git(repoPath, 'switch', '-q', COMPARE)

    await resolve(commitIn(repoPath).slice(0, 10))

    expect(commentStatus()).toBe('resolved')
  })

  it('accepts a commit made in a linked worktree', async () => {
    git(repoPath, 'worktree', 'add', '-q', worktreePath, COMPARE)

    await resolve(commitIn(worktreePath))

    expect(commentStatus()).toBe('resolved')
  })

  it('accepts a new commit after the compare branch was rebased', async () => {
    commitIn(repoPath, 'chore: move main forward')
    git(repoPath, 'switch', '-q', COMPARE)
    git(repoPath, 'rebase', '-q', 'main')

    await resolve(commitIn(repoPath))

    expect(commentStatus()).toBe('resolved')
  })

  it('refuses a commit on a branch stacked on the compare branch', async () => {
    git(repoPath, 'switch', '-qc', 'feature/stacked', COMPARE)
    await expectRefused(commitIn(repoPath), `is not on ${COMPARE}`)
  })

  it('refuses a commit made in the main checkout when the branch is in a worktree', async () => {
    git(repoPath, 'worktree', 'add', '-q', worktreePath, COMPARE)
    await expectRefused(commitIn(repoPath), `is not on ${COMPARE}`)
  })

  it('refuses a commit the reviewer had already seen', async () => {
    await expectRefused(reviewedSha, 'was already on the branch')
  })

  it('refuses a missing commit_sha', async () => {
    await expectRefused(undefined, 'commit_sha is required')
  })

  it('refuses a ref name, which can move after the check', async () => {
    git(repoPath, 'switch', '-q', COMPARE)
    commitIn(repoPath)
    await expectRefused('HEAD', 'commit_sha is required')
  })

  it('refuses an unknown commit', async () => {
    await expectRefused('d'.repeat(40), 'Commit not found')
  })
})

describe('complete_assignment', () => {
  it('reports the comments that are still open and ends the session', async () => {
    const data = json(await call('complete_assignment'))

    expect(data.open_comments).toBe(2)
    expect(data.message).toContain('2 comments are still open')
    expect(store.getReview(repoPath, prId, reviewId).fix_started_at).toBeNull()
  })

  it('reports the work as done when no comment is open', async () => {
    for (const comment_id of ['RVW-001', 'RVW-002']) {
      await call('mark_wont_fix', { comment_id, resolution_comment: 'Intended' })
    }

    const data = json(await call('complete_assignment'))

    expect(data.open_comments).toBe(0)
    expect(data.message).toContain('the work is done')
  })
})
