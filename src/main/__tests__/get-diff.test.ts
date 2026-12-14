// src/main/__tests__/get-diff.test.ts
//
// Diffs produced by the real git binary, so the flags passed to git and the
// parser that reads its output are checked together.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getDiff } from '../git/diff-parser'
import { getCommitDiff } from '../git/commits'

describe('getDiff', () => {
  let repoPath: string

  function git(...args: string[]): string {
    return execFileSync('git', args, { cwd: repoPath, encoding: 'utf8', stdio: 'pipe' }).trim()
  }

  function write(file: string, content: string): void {
    fs.writeFileSync(path.join(repoPath, file), content)
  }

  function commitAll(message: string): void {
    git('add', '-A')
    git('commit', '-m', message)
  }

  /** Commits `before` on main, then `after` on a feature branch. */
  function changeFile(file: string, before: string, after: string): void {
    write(file, before)
    commitAll('add file')
    git('checkout', '-b', 'feature')
    write(file, after)
    commitAll('change file')
  }

  beforeEach(() => {
    repoPath = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-get-diff-'))
    git('init', '-b', 'main')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    git('config', 'commit.gpgsign', 'false')
  })

  afterEach(() => fs.rmSync(repoPath, { recursive: true, force: true }))

  it('leaves out commits made on the base branch after the compare branch was cut', async () => {
    changeFile('app.js', 'one\n', 'two\n')
    git('checkout', 'main')
    write('main-only.txt', 'new on main\n')
    commitAll('move main ahead')

    const files = await getDiff(repoPath, 'main', 'feature')

    expect(files.map((f) => f.newPath)).toEqual(['app.js'])
  })

  it('compares the two tips when the branches share no history', async () => {
    write('app.js', 'one\n')
    commitAll('main root')
    git('checkout', '--orphan', 'feature')
    write('app.js', 'two\n')
    commitAll('feature root')

    const files = await getDiff(repoPath, 'main', 'feature')

    expect(files.map((f) => f.newPath)).toEqual(['app.js'])
  })

  it('reports an unknown ref as an error', async () => {
    write('app.js', 'one\n')
    commitAll('root')

    await expect(getDiff(repoPath, 'main', 'missing')).rejects.toThrow()
  })

  it.each([
    ['spaces', 'my file.txt'],
    ['non-ASCII characters', 'résumé.txt'],
    ['a " b/" sequence', 'a b/c.txt'],
    ['quotes and a tab', 'say "hi"\tnow.txt'],
  ])('keeps a path with %s intact', async (_label, file) => {
    fs.mkdirSync(path.dirname(path.join(repoPath, file)), { recursive: true })
    changeFile(file, 'one\n', 'two\n')

    const [parsed] = await getDiff(repoPath, 'main', 'feature')

    expect(parsed).toMatchObject({ oldPath: file, newPath: file, isRenamed: false })
  })

  it('reads both paths of a renamed file that contains spaces', async () => {
    write('old name.txt', 'same content\n')
    commitAll('add file')
    git('checkout', '-b', 'feature')
    git('mv', 'old name.txt', 'new name.txt')
    commitAll('rename')

    const [parsed] = await getDiff(repoPath, 'main', 'feature')

    expect(parsed).toMatchObject({
      oldPath: 'old name.txt',
      newPath: 'new name.txt',
      isRenamed: true,
    })
  })

  it('keeps the path of an added or deleted file that contains spaces', async () => {
    write('old file.txt', 'old\n')
    commitAll('add file')
    git('checkout', '-b', 'feature')
    git('rm', 'old file.txt')
    write('new file.txt', 'completely different\n')
    commitAll('swap files')

    const files = await getDiff(repoPath, 'main', 'feature')

    expect(files).toEqual([
      expect.objectContaining({ newPath: 'new file.txt', isNew: true, isRenamed: false }),
      expect.objectContaining({ newPath: 'old file.txt', isDeleted: true, isRenamed: false }),
    ])
  })

  it('keeps the path of a file without text hunks that contains spaces', async () => {
    changeFile('my image.bin', 'a\0b', 'a\0c')

    const [parsed] = await getDiff(repoPath, 'main', 'feature')

    expect(parsed).toMatchObject({ newPath: 'my image.bin', isRenamed: false, lines: [] })
  })

  it('shows a removed line whose content starts with "-- "', async () => {
    changeFile('q.sql', '-- note\nselect 1;\nselect 2;\n', 'select 1;\nselect 3;\n')

    const [parsed] = await getDiff(repoPath, 'main', 'feature')

    expect(
      parsed.lines
        .filter((l) => l.type === 'removed')
        .map(({ content, oldLineNumber }) => [content, oldLineNumber])
    ).toEqual([
      ['-- note', 1],
      ['select 2;', 3],
    ])
  })

  it('shows an added line whose content starts with "++ "', async () => {
    changeFile('notes.txt', 'one\n', '++ note\none\n')

    const [parsed] = await getDiff(repoPath, 'main', 'feature')

    expect(parsed.lines.filter((l) => l.type === 'added').map((l) => l.content)).toEqual([
      '++ note',
    ])
  })

  it.each([
    ['diff.noprefix', 'true'],
    ['diff.mnemonicPrefix', 'true'],
    ['color.ui', 'always'],
    ['diff.external', 'true'],
  ])('reads the diff the same way when the user sets %s', async (key, value) => {
    changeFile('app.js', 'one\n', 'two\n')
    git('config', key, value)

    const files = await getDiff(repoPath, 'main', 'feature')

    expect(files).toEqual([
      expect.objectContaining({ oldPath: 'app.js', newPath: 'app.js', isRenamed: false }),
    ])
    expect(files[0].lines.map((l) => l.type)).toEqual(['hunk-header', 'removed', 'added'])
  })

  it('reads a single commit with the same path handling', async () => {
    changeFile('résumé 1.txt', 'one\n', 'two\n')

    const [parsed] = await getCommitDiff(repoPath, git('rev-parse', 'feature'))

    expect(parsed).toMatchObject({ newPath: 'résumé 1.txt', isRenamed: false })
  })
})
