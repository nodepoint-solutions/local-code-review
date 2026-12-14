// src/main/__tests__/comment-anchors.test.ts
//
// Where a review comment lands after the branches move, checked through the
// read model the app renders, against real git history.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { ReviewStore } from '../../shared/review-store'
import { getPrDetail } from '../services/pr-service'
import { callTool } from '../../mcp-server/tools'
import { git, shaOf } from './helpers/git-fixture'
import { extractContext } from '../../shared/diff-utils'
import type { ParsedLine, PrDetail } from '../../shared/types'
import type { SocketClient } from '../../mcp-server/socket-client'

const numbered = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`)

describe('comment anchors', () => {
  const store = new ReviewStore()
  const socket = { emit: () => {} } as unknown as SocketClient
  let repoPath: string
  let prId: string
  let reviewId: string

  function write(file: string, lines: string[]): void {
    fs.writeFileSync(path.join(repoPath, file), lines.join('\n') + '\n')
  }

  function commit(message: string): void {
    git(repoPath, 'add', '-A', '.')
    git(repoPath, 'commit', '-qm', message)
  }

  const load = (): Promise<PrDetail> => getPrDetail(store, repoPath, prId)

  async function findLine(file: string, content: string, type?: string): Promise<number> {
    const { diff } = await load()
    const line = diff
      .find((f) => f.newPath === file)!
      .lines.find((l) => l.content === content && (!type || l.type === type))
    return line!.diffLineNumber
  }

  /** Comments on the given lines, with the context that the app records. */
  async function commentOn(file: string, first: string, last = first, type?: string) {
    const { diff } = await load()
    const start = await findLine(file, first, type)
    const end = await findLine(file, last, type)
    const context = extractContext(diff.find((f) => f.newPath === file)!.lines, start, end)
    store.addComment(repoPath, prId, reviewId, {
      file,
      start_line: start,
      end_line: end,
      side: 'right',
      body: `about ${first}`,
      context: context.map(({ diffLineNumber, type, content }) => ({
        line: diffLineNumber,
        type,
        content,
      })),
    })
  }

  /** The code each comment is shown on, or 'outdated'. */
  function anchors({ diff, review }: PrDetail): (string[] | 'outdated')[] {
    return review!.comments.map((c) => {
      if (c.is_stale) return 'outdated'
      const lines: ParsedLine[] = diff.find((f) => f.newPath === c.file)!.lines
      return lines
        .filter((l) => l.diffLineNumber >= c.start_line && l.diffLineNumber <= c.end_line)
        .map((l) => l.content)
    })
  }

  beforeEach(() => {
    repoPath = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-anchors-'))
    git(repoPath, 'init', '-q', '-b', 'main')
    git(repoPath, 'config', 'user.email', 'test@example.com')
    git(repoPath, 'config', 'user.name', 'Test User')
    git(repoPath, 'config', 'commit.gpgsign', 'false')
    fs.writeFileSync(path.join(repoPath, '.gitignore'), '.reviews\n')
    write('app.txt', ['top', 'to remove', 'bottom'])
    commit('initial')
    git(repoPath, 'switch', '-qc', 'feature')
    write('app.txt', ['top', ...numbered(1, 10), 'bottom'])
    commit('feature')
    prId = store.createPR(repoPath, {
      title: 'PR',
      description: null,
      base_branch: 'main',
      compare_branch: 'feature',
    }).id
    reviewId = store.createReview(repoPath, prId, {
      base_sha: shaOf(repoPath, 'main'),
      compare_sha: shaOf(repoPath, 'feature'),
    }).id
  })

  afterEach(() => fs.rmSync(repoPath, { recursive: true, force: true }))

  describe.each(['submitted', 'in progress'])('on a review that is %s', (state) => {
    function submitIfNeeded(): void {
      if (state === 'submitted') store.submitReview(repoPath, prId, reviewId)
    }

    it('follows its line when lines are added above it', async () => {
      await commentOn('app.txt', 'line 4')
      submitIfNeeded()
      write('app.txt', ['top', 'new a', 'new b', ...numbered(1, 10), 'bottom'])
      commit('insert')

      expect(anchors(await load())).toEqual([['line 4']])
      // A second read starts from the positions the first one left behind
      write('app.txt', ['top', 'new b', ...numbered(1, 10), 'bottom'])
      commit('remove one')
      expect(anchors(await load())).toEqual([['line 4']])
    })

    it('keeps the lines of a range that an edit left in place', async () => {
      await commentOn('app.txt', 'line 4', 'line 6')
      submitIfNeeded()
      write('app.txt', ['top', ...numbered(1, 5), 'changed', ...numbered(7, 10), 'bottom'])
      commit('edit end of range')

      expect(anchors(await load())).toEqual([['line 4', 'line 5']])
    })

    it('becomes outdated when its line is rewritten', async () => {
      await commentOn('app.txt', 'line 4')
      submitIfNeeded()
      write('app.txt', ['top', ...numbered(1, 3), 'changed', ...numbered(5, 10), 'bottom'])
      commit('edit the line')

      expect(anchors(await load())).toEqual(['outdated'])
    })

    it('becomes outdated when its file leaves the diff', async () => {
      await commentOn('app.txt', 'line 4')
      submitIfNeeded()
      write('app.txt', ['top', 'to remove', 'bottom'])
      commit('revert')

      expect(anchors(await load())).toEqual(['outdated'])
    })

    it('follows its line into a renamed file', async () => {
      await commentOn('app.txt', 'line 4')
      submitIfNeeded()
      git(repoPath, 'mv', 'app.txt', 'renamed.txt')
      commit('rename')

      const detail = await load()

      expect(detail.review!.comments[0].file).toBe('renamed.txt')
      expect(anchors(detail)).toEqual([['line 4']])
    })

    it('stays on a removed line when the base branch is merged in', async () => {
      await commentOn('app.txt', 'to remove', 'to remove', 'removed')
      submitIfNeeded()
      git(repoPath, 'switch', '-q', 'main')
      write('app.txt', ['header', 'top', 'to remove', 'bottom'])
      commit('main moves')
      git(repoPath, 'switch', '-q', 'feature')
      git(repoPath, 'merge', '-q', 'main', '-m', 'merge main')

      expect(anchors(await load())).toEqual([['to remove']])
    })

    it('becomes outdated rather than moving when the recorded code does not match', async () => {
      store.addComment(repoPath, prId, reviewId, {
        file: 'app.txt',
        start_line: 5,
        end_line: 5,
        side: 'right',
        body: 'anchored by an older version',
        context: [{ line: 5, type: 'added', content: 'some other code' }],
      })
      submitIfNeeded()
      write('app.txt', ['top', 'new', ...numbered(1, 10), 'bottom'])
      commit('insert')

      expect(anchors(await load())).toEqual(['outdated'])
    })
  })

  it('keeps the recorded position of a submitted review on disk', async () => {
    await commentOn('app.txt', 'line 4')
    store.submitReview(repoPath, prId, reviewId)
    const before = store.getReview(repoPath, prId, reviewId)
    write('app.txt', ['top', 'new', ...numbered(5, 10), 'bottom'])
    commit('drop the line')

    await load()

    expect(store.getReview(repoPath, prId, reviewId)).toEqual(before)
  })

  it('does not call a review stale when only the base branch moves ahead', async () => {
    await commentOn('app.txt', 'line 4')
    store.submitReview(repoPath, prId, reviewId)
    git(repoPath, 'switch', '-q', 'main')
    write('other.txt', ['x'])
    commit('main moves')

    expect((await load()).isStale).toBe(false)
  })

  describe('when a fix makes another open comment outdated', () => {
    beforeEach(async () => {
      await commentOn('app.txt', 'line 2')
      await commentOn('app.txt', 'line 9')
      store.submitReview(repoPath, prId, reviewId)
      write('app.txt', ['top', ...numbered(3, 8), 'rewritten', 'bottom'])
      commit('fix the first comment')
      store.resolveComment(repoPath, prId, reviewId, 'RVW-001', 'resolved', {
        comment: 'done',
        resolved_by: 'agent',
        resolved_at: new Date().toISOString(),
      })
      await load()
    })

    it('keeps the round open', async () => {
      expect((await load()).review!.status).toBe('submitted')
    })

    it('still gives the comment to the agent', async () => {
      const result = await callTool(
        'get_open_issues',
        { repo_path: repoPath, pr_id: prId, review_id: reviewId },
        socket,
        'Claude Code'
      )
      const { open_issues } = JSON.parse(result.content[0].text)
      expect(open_issues.map((c: { id: string }) => c.id)).toEqual(['RVW-002'])
    })
  })

  it('counts an outdated comment as open for the agent and the PR list', async () => {
    // An in-progress review records the outdated state on disk
    await commentOn('app.txt', 'line 4')
    write('app.txt', ['top', 'all different', 'bottom'])
    commit('rewrite')
    await load()
    store.submitReview(repoPath, prId, reviewId)
    expect(store.getReview(repoPath, prId, reviewId).comments[0].is_stale).toBe(true)

    const args = { repo_path: repoPath, pr_id: prId }
    const read = async (tool: string) =>
      JSON.parse((await callTool(tool, args, socket, 'Claude Code')).content[0].text)

    expect((await read('get_open_issues')).open_issues).toHaveLength(1)
    expect((await read('get_pr')).open_comments).toBe(1)
    expect((await read('complete_assignment')).open_comments).toBe(1)
    expect((await load()).review!.status).toBe('submitted')
  })
})
