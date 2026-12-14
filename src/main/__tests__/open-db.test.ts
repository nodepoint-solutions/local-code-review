// src/main/__tests__/open-db.test.ts
import { describe, it, expect, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getDb } from '../db'
import { insertRepo, listRepos } from '../db/repos'

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-user-data-'))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => userData, getAppPath: () => process.cwd() },
}))

describe('getDb', () => {
  afterEach(() => {
    getDb().close()
    fs.rmSync(userData, { recursive: true, force: true })
  })

  it('opens the database file of the app with the installed SQLite binary', () => {
    const db = getDb()
    insertRepo(db, '/work/repo', 'repo')

    expect(listRepos(db)).toHaveLength(1)
    expect(fs.existsSync(path.join(userData, 'pr-reviewer.sqlite'))).toBe(true)
  })
})
