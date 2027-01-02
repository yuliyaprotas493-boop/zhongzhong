// Load the actual TypeScript modules (including ?raw assets) without a listener,
// debugger, credentials or model requests. node:test propagates assertion failures.
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'

const suites = [
  'edition.test.ts',
  'worldSchema.test.ts',
  'mortal-world.test.ts',
  'readingFlow.test.ts',
  'widgetLease.test.ts',
  'timeline.test.ts',
  'sceneThread.test.ts',
  'widgetStreaming.test.ts',
  'saveCard.test.ts',
  'fact-gate-rollback.mjs',
  'fact-gate-post-done.mjs',
  'fact-gate-partial-meta.mjs',
  'candidate-atomicity.mjs',
  'transaction-context.mjs',
  'm18-reader-wire-hidden.mjs',
  's01_snapshot_records.mjs'
]

const server = await createServer({
  configFile:false,
  // Exercise the same message stream and Vue primitives as the phone UI.
  plugins:[vue()],
  appType:'custom',
  logLevel:'silent',
  server:{ middlewareMode:true, hmr:false, watch:null, ws:false },
  optimizeDeps:{ noDiscovery:true, include:[] }
})
try {
  for (const name of suites) {
    await server.ssrLoadModule('/tests/'+name)
    console.log('Loaded',name)
  }
} finally {
  await server.close()
}
