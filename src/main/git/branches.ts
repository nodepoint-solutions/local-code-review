import { execGit } from './runner'

export async function listBranches(repoPath: string): Promise<string[]> {
  const output = await execGit(repoPath, ['branch', '--format=%(refname:short)'])
  return output
    .split('\n')
    .map((b) => b.trim())
    .filter(Boolean)
}

export async function resolveSha(repoPath: string, ref: string): Promise<string> {
  const output = await execGit(repoPath, ['rev-parse', '--verify', ref])
  return output.trim()
}

/**
 * Whether `ancestor` is reachable from `descendant`. A SHA that git no longer
 * knows, such as one pruned after a rebase, counts as not an ancestor.
 */
export async function isAncestor(
  repoPath: string,
  ancestor: string,
  descendant: string
): Promise<boolean> {
  try {
    await execGit(repoPath, ['merge-base', '--is-ancestor', ancestor, descendant])
    return true
  } catch {
    return false
  }
}

export async function isGitRepo(dirPath: string): Promise<boolean> {
  try {
    await execGit(dirPath, ['rev-parse', '--git-dir'])
    return true
  } catch {
    return false
  }
}

export async function getRemoteOriginUrl(repoPath: string): Promise<string | null> {
  try {
    const output = await execGit(repoPath, ['remote', 'get-url', 'origin'])
    return output.trim() || null
  } catch {
    return null
  }
}

export function parseGithubRemote(url: string): { owner: string; repo: string } | null {
  // SSH: git@github.com:owner/repo.git
  const sshMatch = url.match(/^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/)
  if (sshMatch) return { owner: sshMatch[1], repo: sshMatch[2] }
  // HTTPS: https://github.com/owner/repo[.git] or https://credentials@github.com/owner/repo[.git]
  const httpsMatch = url.match(/^https?:\/\/(?:[^@]+@)?github\.com\/([^/]+)\/(.+?)(?:\.git)?$/)
  if (httpsMatch) return { owner: httpsMatch[1], repo: httpsMatch[2] }
  return null
}

export async function isWorkingDirClean(repoPath: string): Promise<boolean> {
  const output = await execGit(repoPath, ['status', '--porcelain'])
  return output.trim() === ''
}

export async function isBranchPushed(repoPath: string, branch: string): Promise<boolean> {
  try {
    // Ask the remote directly for the branch tip SHA
    const lsRemoteOutput = await execGit(repoPath, ['ls-remote', '--heads', 'origin', branch])
    if (lsRemoteOutput.trim() === '') return false // branch doesn't exist on remote
    const remoteSha = lsRemoteOutput.trim().split('\t')[0]
    // Compare with local branch tip
    const localSha = (await execGit(repoPath, ['rev-parse', `refs/heads/${branch}`])).trim()
    return localSha === remoteSha
  } catch {
    return false
  }
}

export async function pushBranch(repoPath: string, branch: string): Promise<void> {
  await execGit(repoPath, ['push', 'origin', branch])
}

export async function fetchOrigin(repoPath: string): Promise<void> {
  try {
    await execGit(repoPath, ['fetch', 'origin'])
  } catch {
    // non-fatal — no network, no remote, etc.
  }
}

/**
 * Whether the branch at `compareSha` is merged into `origin/<baseBranch>`.
 *
 * Ancestry finds merge commits and fast-forwards. Squash and rebase merges
 * put new commits on base, so a content check follows: the branch counts as
 * merged when merging it into base would leave base's tree unchanged. Any
 * doubt, such as a conflict or a git without `merge-tree --write-tree`,
 * reports "not merged" rather than closing a PR that is still open.
 */
export async function isMergedIntoRemote(
  repoPath: string,
  compareSha: string,
  baseBranch: string
): Promise<boolean> {
  const remoteBase = `origin/${baseBranch}`
  try {
    await execGit(repoPath, ['merge-base', '--is-ancestor', compareSha, remoteBase])
    return true
  } catch {
    // Not an ancestor: fall through to the content check.
  }
  try {
    const mergeBase = (await execGit(repoPath, ['merge-base', remoteBase, compareSha])).trim()
    // A branch whose commits cancel out would always match base's tree.
    if ((await treeOf(repoPath, compareSha)) === (await treeOf(repoPath, mergeBase))) return false
    const merged = await execGit(repoPath, ['merge-tree', '--write-tree', remoteBase, compareSha])
    return merged.split('\n')[0].trim() === (await treeOf(repoPath, remoteBase))
  } catch {
    return false
  }
}

async function treeOf(repoPath: string, ref: string): Promise<string> {
  return (await execGit(repoPath, ['rev-parse', `${ref}^{tree}`])).trim()
}
