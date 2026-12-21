export interface UpdateInfo {
  version: string
  url: string
  dmgUrl: string | null
  /** Checksum of the DMG as GitHub reports it, for example "sha256:…" */
  dmgDigest: string | null
}

export interface Release {
  tag_name: string
  html_url: string
  assets: { name: string; browser_download_url: string; digest?: string | null }[]
}

function parseSemver(tag: string): [number, number, number] | null {
  const match = tag.match(/^v?(\d+)\.(\d+)\.(\d+)$/)
  if (!match) return null
  return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10)]
}

function isNewer(candidate: [number, number, number], current: [number, number, number]): boolean {
  for (let i = 0; i < 3; i++) {
    if (candidate[i] > current[i]) return true
    if (candidate[i] < current[i]) return false
  }
  return false
}

/** The file a user on this platform downloads, as the release workflow names it */
function isDownloadFor(name: string, platform: NodeJS.Platform, arch: string): boolean {
  if (platform === 'darwin') return name.endsWith(`-${arch}.dmg`)
  if (platform === 'win32') return name.endsWith('.exe')
  return name.endsWith('.AppImage') || name.endsWith('.deb')
}

/**
 * The update a newer release offers this platform, or null. A release counts
 * only once its download for this platform is attached, because GitHub
 * publishes the release before the workflow has uploaded every file, so that
 * nobody is offered a version they cannot download yet.
 */
export function pickUpdate(
  release: Release,
  currentVersion: string,
  platform: NodeJS.Platform,
  arch: string
): UpdateInfo | null {
  const current = parseSemver(currentVersion)
  const latest = parseSemver(release.tag_name)
  if (!current || !latest || !isNewer(latest, current)) return null

  const download = release.assets.find((a) => isDownloadFor(a.name, platform, arch))
  if (!download) return null

  const dmg = platform === 'darwin' ? download : null
  return {
    version: release.tag_name,
    url: release.html_url,
    dmgUrl: dmg?.browser_download_url ?? null,
    dmgDigest: dmg?.digest ?? null,
  }
}
