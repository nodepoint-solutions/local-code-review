import https from 'https'
import { app } from 'electron'
import { pickUpdate, type Release, type UpdateInfo } from './update-release'

function fetchJson(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'local-code-review-app' } }, (res) => {
      // A rate limit or outage answers with an error body rather than a release,
      // so any status other than 200 counts as a failed check
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`GitHub answered ${res.statusCode}`))
        return
      }
      let data = ''
      res.on('data', (chunk: Buffer) => {
        data += chunk
      })
      res.on('end', () => {
        try {
          resolve(JSON.parse(data))
        } catch (e) {
          reject(e)
        }
      })
    })
    req.on('error', reject)
    req.setTimeout(10_000, () => {
      req.destroy()
      reject(new Error('timeout'))
    })
  })
}

/**
 * Resolves to null when no newer release is ready to download, and rejects when the check
 * itself fails, so that a manual check can tell "up to date" from "could not check".
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const release = (await fetchJson(
    'https://api.github.com/repos/nodepoint-solutions/local-code-review/releases/latest'
  )) as Release
  return pickUpdate(release, app.getVersion(), process.platform, process.arch)
}
