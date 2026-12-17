// Build-time only. Copy exactly the reviewed modules, never a whole pkg or public directory.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const pins = {
  'observer.mjs': 'beb8339f7a7128b7b20314179df593931beeeba42cc5324a007e8ca7b36f0610',
  'worker-client.mjs': '571e78e280f58bdccdc7c25805fc91a43fd674ec64652e8ac950bd7e74b244b1',
  'worker-endpoint.mjs': '2091f9819ecc2ffe8566582161cf4ace7e9ad6e3996f4cf2be86d4b2aa149f5d',
  'worker-server.mjs': '1db4ff50c0173de8b638cf2f8bac8c474e3c496da619d1f3c4f53cd3b9154749',
  'compat.mjs': '9e44cce042b9103a0d896acfd0f813b6b79c19f0525c45435e6099e6537bd660',
  'pkg/sgr_stream.js': '9e1694f6922c3d2a00b93db82e56ab8b7f2c2c5b3a6a8bd99645ee34da2dfe78',
  'pkg/sgr_stream_bg.wasm': 'aaa935ef5c0f73d61ddbae00be78c25404869a2ec163df7d520c1ed559de87a8',
}
export function auditAssets() {
  return Object.entries(pins).map(([name, digest]) => {
    const source = readFileSync(new URL('./r22/' + name, import.meta.url))
    if (createHash('sha256').update(source).digest('hex') !== digest) throw Error('R22 integrity mismatch: ' + name)
    return { type:'asset' as const, fileName:'assets/r22/' + name, source }
  })
}
