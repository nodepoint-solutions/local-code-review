// src/main/__tests__/branches.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import { parseGithubRemote, isMergedIntoRemote } from '../git/branches'
import { makeGitRepo, git, shaOf, type GitFixture } from './helpers/git-fixture'

describe('parseGithubRemote', () => {
  it('parses SSH URL', () => {
    expect(parseGithubRemote('git@github.com:owner/repo.git')).toEqual({
      owner: 'owner',
      repo: 'repo',
    })
  })

  it('parses HTTPS URL', () => {
    expect(parseGithubRemote('https://github.com/owner/repo.git')).toEqual({
      owner: 'owner',
      repo: 'repo',
    })
  })

  it('parses HTTPS URL without .git suffix', () => {
    expect(parseGithubRemote('https://github.com/owner/repo')).toEqual({
      owner: 'owner',
      repo: 'repo',
    })
  })

  it('parses HTTP URL', () => {
    expect(parseGithubRemote('http://github.com/owner/repo.git')).toEqual({
      owner: 'owner',
      repo: 'repo',
    })
  })

  it('parses HTTPS URL with embedded credentials', () => {
    expect(parseGithubRemote('https://x-access-token:TOKEN@github.com/owner/repo.git')).toEqual({
      owner: 'owner',
      repo: 'repo',
    })
  })

  it('returns null for invalid URLs', () => {
    expect(parseGithubRemote('https://gitlab.com/owner/repo.git')).toBeNull()
  })
})

describe('isMergedIntoRemote', () => {
  let fixture: GitFixture
  let repoPath: string

  beforeEach(() => {
    fixture = makeGitRepo()
    repoPath = fixture.repoPath
    git(repoPath, 'switch', '-qc', 'remote-main')
  })

  afterEach(() => {
    fixture.cleanup()
  })

  function commitFile(name: string, content: string, message: string): void {
    fs.writeFileSync(path.join(repoPath, name), content)
    git(repoPath, 'add', '-A')
    git(repoPath, 'commit', '-qm', message)
  }

  /** Points origin/main at the scratch branch, standing in for a fetched remote. */
  function publishRemoteMain(): void {
    git(repoPath, 'update-ref', 'refs/remotes/origin/main', 'remote-main')
  }

  function squashMergeFeature(): void {
    git(repoPath, 'merge', '-q', '--squash', 'feature/change')
    git(repoPath, 'commit', '-qm', 'feat: change output (#1)')
  }

  function isFeatureMerged(branch = 'feature/change'): Promise<boolean> {
    return isMergedIntoRemote(repoPath, shaOf(repoPath, branch), 'main')
  }

  it('detects a merge commit', async () => {
    git(repoPath, 'merge', '-q', '--no-ff', '-m', 'Merge feature', 'feature/change')
    publishRemoteMain()
    expect(await isFeatureMerged()).toBe(true)
  })

  it('detects a squash merge', async () => {
    squashMergeFeature()
    publishRemoteMain()
    expect(await isFeatureMerged()).toBe(true)
  })

  it('detects a rebase merge', async () => {
    commitFile('other.js', 'module.exports = 2\n', 'feat: unrelated work')
    git(repoPath, 'cherry-pick', 'main..feature/change')
    publishRemoteMain()
    expect(await isFeatureMerged()).toBe(true)
  })

  it('detects a squash merge after more commits on base', async () => {
    squashMergeFeature()
    commitFile('other.js', 'module.exports = 2\n', 'feat: unrelated work')
    publishRemoteMain()
    expect(await isFeatureMerged()).toBe(true)
  })

  it('reports not merged when base later changed the same lines', async () => {
    squashMergeFeature()
    commitFile('app.js', 'console.log("v3")\n', 'feat: change output again')
    publishRemoteMain()
    expect(await isFeatureMerged()).toBe(false)
  })

  it('reports not merged for an unmerged branch', async () => {
    commitFile('other.js', 'module.exports = 2\n', 'feat: unrelated work')
    publishRemoteMain()
    expect(await isFeatureMerged()).toBe(false)
  })

  it('reports merged when the same change reached base another way', async () => {
    commitFile('app.js', 'console.log("v2")\n', 'feat: change output elsewhere')
    commitFile('extra.js', 'module.exports = 1\n', 'feat: add extra module elsewhere')
    publishRemoteMain()
    expect(await isFeatureMerged()).toBe(true)
  })

  it('reports not merged when the branch has no net change', async () => {
    git(repoPath, 'switch', '-qc', 'feature/undo', 'main')
    commitFile('app.js', 'console.log("tmp")\n', 'feat: try something')
    commitFile('app.js', 'console.log("v1")\n', 'revert: try something')
    git(repoPath, 'switch', '-q', 'remote-main')
    commitFile('other.js', 'module.exports = 2\n', 'feat: unrelated work')
    publishRemoteMain()
    expect(await isFeatureMerged('feature/undo')).toBe(false)
  })

  it('reports not merged when origin/<base> does not exist', async () => {
    squashMergeFeature()
    expect(await isFeatureMerged()).toBe(false)
  })
})
