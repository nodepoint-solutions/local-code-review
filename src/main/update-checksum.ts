import { createHash } from 'crypto'
import fs from 'fs'
import { pipeline } from 'stream/promises'

/**
 * Checks a downloaded update against the digest that GitHub publishes for the
 * release asset, in the form "sha256:<hex>". Rejects when they differ, and
 * when there is no digest to check against.
 */
export async function verifyChecksum(filePath: string, digest: string | null): Promise<void> {
  if (!digest?.startsWith('sha256:')) {
    throw new Error('The release has no checksum for this download')
  }
  const hash = createHash('sha256')
  await pipeline(fs.createReadStream(filePath), hash)
  if (`sha256:${hash.digest('hex')}` !== digest.toLowerCase()) {
    throw new Error('The download does not match the checksum of the release')
  }
}
