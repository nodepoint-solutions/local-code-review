import { execGit, GitError } from './runner'
import type { ParsedFile, ParsedLine } from '../../shared/types'

/**
 * Fixes the output format that parseDiff reads, so that the user's own git
 * config (colours, path prefixes, external diff tools) cannot change it.
 */
export const DIFF_FORMAT = [
  '--unified=3',
  '--no-color',
  '--no-ext-diff',
  '--src-prefix=a/',
  '--dst-prefix=b/',
]

/**
 * Returns the parsed changes that compareSha adds since it left baseSha.
 * The diff starts at the merge base rather than at the tip of the base branch,
 * so that commits made on the base branch later do not appear as reversals.
 */
export async function getDiff(
  repoPath: string,
  baseSha: string,
  compareSha: string
): Promise<ParsedFile[]> {
  const from = (await findMergeBase(repoPath, baseSha, compareSha)) ?? baseSha
  return diffCommits(repoPath, from, compareSha)
}

/** Returns the parsed changes from one commit to another, whatever their history. */
export async function diffCommits(
  repoPath: string,
  from: string,
  to: string
): Promise<ParsedFile[]> {
  if (from === to) return []
  return parseDiff(await execGit(repoPath, ['diff', ...DIFF_FORMAT, from, to, '--']))
}

/** The commit where two refs diverged, or null when they share no history. */
export async function findMergeBase(
  repoPath: string,
  a: string,
  b: string
): Promise<string | null> {
  try {
    return (await execGit(repoPath, ['merge-base', a, b])).trim()
  } catch (err) {
    // Exit code 1 means "no common ancestor". Other codes are real failures.
    if (err instanceof GitError && err.code === 1) return null
    throw err
  }
}

/** Decodes a path that git wrapped in quotes because of special characters. */
function unquotePath(raw: string): string {
  if (!raw.startsWith('"')) return raw
  const escapes: Record<string, string> = {
    a: '\x07',
    b: '\b',
    t: '\t',
    n: '\n',
    v: '\v',
    f: '\f',
    r: '\r',
  }
  return raw
    .slice(1, -1)
    .replace(/\\([0-7]{3}|.)/g, (_match, code: string) =>
      code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : (escapes[code] ?? code)
    )
}

/**
 * Reads the old and new path of one file block. A rename or copy names both
 * paths on lines of their own. In every other block the two paths are equal,
 * so the header is the same path twice and splits at its middle, which holds
 * for paths that contain spaces.
 */
function parsePaths(lines: string[]): { oldPath: string; newPath: string } {
  const firstHunk = lines.findIndex((l) => l.startsWith('@@'))
  const header = firstHunk === -1 ? lines : lines.slice(0, firstHunk)
  const from = header.find((l) => /^(rename|copy) from /.test(l))
  const to = header.find((l) => /^(rename|copy) to /.test(l))
  if (from && to) {
    return {
      oldPath: unquotePath(from.replace(/^(rename|copy) from /, '')),
      newPath: unquotePath(to.replace(/^(rename|copy) to /, '')),
    }
  }
  const samePath = unquotePath(lines[0].slice(0, (lines[0].length - 1) / 2)).replace(/^a\//, '')
  return { oldPath: samePath, newPath: samePath }
}

export function parseDiff(raw: string): ParsedFile[] {
  if (!raw.trim()) return []

  const files: ParsedFile[] = []
  const fileBlocks = raw.split(/^diff --git /m).filter(Boolean)

  for (const block of fileBlocks) {
    const lines = block.split('\n')
    const { oldPath, newPath } = parsePaths(lines)

    const isNew = block.includes('\nnew file mode')
    const isDeleted = block.includes('\ndeleted file mode')
    const isRenamed = oldPath !== newPath

    const parsedLines: ParsedLine[] = []
    let diffLineNumber = 0
    let oldLine = 0
    let newLine = 0
    let inHunk = false

    for (const rawLine of lines) {
      if (rawLine.startsWith('@@')) {
        inHunk = true
        const match = rawLine.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
        if (match) {
          oldLine = parseInt(match[1], 10)
          newLine = parseInt(match[2], 10)
          if (isNew) oldLine = 0
          if (isDeleted) newLine = 0
        }
        diffLineNumber++
        parsedLines.push({
          diffLineNumber,
          type: 'hunk-header',
          content: rawLine,
          oldLineNumber: null,
          newLineNumber: null,
        })
        continue
      }

      if (!inHunk) continue

      if (rawLine.startsWith('+')) {
        diffLineNumber++
        parsedLines.push({
          diffLineNumber,
          type: 'added',
          content: rawLine.slice(1),
          oldLineNumber: null,
          newLineNumber: newLine,
        })
        newLine++
      } else if (rawLine.startsWith('-')) {
        diffLineNumber++
        parsedLines.push({
          diffLineNumber,
          type: 'removed',
          content: rawLine.slice(1),
          oldLineNumber: oldLine,
          newLineNumber: null,
        })
        oldLine++
      } else if (rawLine.startsWith(' ')) {
        diffLineNumber++
        parsedLines.push({
          diffLineNumber,
          type: 'context',
          content: rawLine.slice(1),
          oldLineNumber: oldLine,
          newLineNumber: newLine,
        })
        oldLine++
        newLine++
      }
    }

    files.push({ oldPath, newPath, isNew, isDeleted, isRenamed, lines: parsedLines })
  }

  return files
}
