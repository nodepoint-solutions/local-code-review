// src/main/__tests__/update-release.test.ts
import { describe, it, expect } from 'vitest'
import { pickUpdate } from '../update-release'

const asset = (name: string) => ({
  name,
  browser_download_url: `https://example.com/${name}`,
  digest: `sha256:${name}`,
})

const release = (names: string[]) => ({
  tag_name: 'v1.2.0',
  html_url: 'https://example.com/releases/v1.2.0',
  assets: names.map(asset),
})

const complete = release([
  'local-code-review_1.2.0_amd64.deb',
  'Local.Code.Review-1.2.0-arm64.dmg',
  'Local.Code.Review-1.2.0.AppImage',
  'Local.Code.Review.Setup.1.2.0.exe',
])

describe('pickUpdate', () => {
  it('offers a newer release that carries the DMG for this Mac', () => {
    expect(pickUpdate(complete, '1.1.0', 'darwin', 'arm64')).toEqual({
      version: 'v1.2.0',
      url: 'https://example.com/releases/v1.2.0',
      dmgUrl: 'https://example.com/Local.Code.Review-1.2.0-arm64.dmg',
      dmgDigest: 'sha256:Local.Code.Review-1.2.0-arm64.dmg',
    })
  })

  it('holds back a release whose files are not uploaded yet', () => {
    expect(pickUpdate(release([]), '1.1.0', 'darwin', 'arm64')).toBeNull()
    expect(pickUpdate(release([]), '1.1.0', 'win32', 'x64')).toBeNull()
    expect(pickUpdate(release([]), '1.1.0', 'linux', 'x64')).toBeNull()
  })

  it('holds back a release that has other platforms’ files but not this one', () => {
    const noMac = release(['Local.Code.Review.Setup.1.2.0.exe', 'Local.Code.Review-1.2.0.AppImage'])
    expect(pickUpdate(noMac, '1.1.0', 'darwin', 'arm64')).toBeNull()
    expect(
      pickUpdate(release(['Local.Code.Review-1.2.0-arm64.dmg']), '1.1.0', 'win32', 'x64')
    ).toBeNull()
    expect(
      pickUpdate(release(['Local.Code.Review-1.2.0-arm64.dmg']), '1.1.0', 'linux', 'x64')
    ).toBeNull()
  })

  it('holds back a Mac release that only has the DMG for another chip', () => {
    expect(pickUpdate(complete, '1.1.0', 'darwin', 'x64')).toBeNull()
  })

  it('offers Windows and Linux a download page with no DMG', () => {
    expect(pickUpdate(complete, '1.1.0', 'win32', 'x64')).toMatchObject({
      version: 'v1.2.0',
      dmgUrl: null,
    })
    expect(
      pickUpdate(release(['local-code-review_1.2.0_amd64.deb']), '1.1.0', 'linux', 'x64')
    ).toMatchObject({
      version: 'v1.2.0',
      dmgUrl: null,
    })
  })

  it('offers nothing when the release is not newer', () => {
    expect(pickUpdate(complete, '1.2.0', 'darwin', 'arm64')).toBeNull()
    expect(pickUpdate(complete, '1.3.0', 'darwin', 'arm64')).toBeNull()
  })

  it('offers nothing for a tag that is not a version', () => {
    expect(pickUpdate({ ...complete, tag_name: 'nightly' }, '1.1.0', 'darwin', 'arm64')).toBeNull()
  })
})
