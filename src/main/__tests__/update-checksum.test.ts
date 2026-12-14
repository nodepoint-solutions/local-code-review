// src/main/__tests__/update-checksum.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { verifyChecksum } from '../update-checksum'

describe('verifyChecksum', () => {
  let file: string

  beforeEach(() => {
    file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-checksum-')), 'update.dmg')
    fs.writeFileSync(file, 'the release')
  })

  afterEach(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }))

  it('accepts the file that the release describes', async () => {
    const digest = createHash('sha256').update('the release').digest('hex')
    await expect(verifyChecksum(file, `sha256:${digest}`)).resolves.toBeUndefined()
  })

  it('refuses a file with other content', async () => {
    const digest = createHash('sha256').update('something else').digest('hex')
    await expect(verifyChecksum(file, `sha256:${digest}`)).rejects.toThrow(/checksum/)
  })

  it('refuses a file that the release gives no checksum for', async () => {
    await expect(verifyChecksum(file, null)).rejects.toThrow(/checksum/)
  })
})
