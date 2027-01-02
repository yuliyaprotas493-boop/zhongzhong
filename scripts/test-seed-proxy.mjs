// Isolated loopback providers. No credentials or external network required.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const calls = []
const api = createServer(async (req, res) => {
  const role = req.url.split('/')[1]
  let raw = ''
  for await (const c of req) raw += c
  calls.push({ path: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null })
  if (role === 'audio' || req.url.endsWith('/content')) {
    res.writeHead(200, { 'content-type': role === 'audio' ? 'audio/mpeg' : 'video/mp4' })
    return res.end('binary-test')
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(
    JSON.stringify(
      role === 'video' ? { id: 'video_1', status: req.method === 'POST' ? 'queued' : 'completed' } : { role },
    ),
  )
})
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
const upstream = await listen(api)
const empty = createServer()
const port = await listen(empty)
await new Promise((resolve) => empty.close(resolve))
const origin = 'http://127.0.0.1:' + port
const env = { PORT: String(port) }
for (const role of ['main', 'helper', 'image', 'video', 'audio']) {
  const prefix = role === 'main' ? 'MODEL_' : 'SEED_' + role.toUpperCase() + '_'
  env[prefix + (role === 'main' ? 'NAME' : 'MODEL')] = role
  env[prefix + 'KEY'] = 'test-key-' + role
  env[prefix + 'ENDPOINT'] = 'http://127.0.0.1:' + upstream + '/' + role
}
const child = spawn(process.execPath, ['server.mjs'], { env, stdio: 'inherit' })
try {
  let html
  for (let i = 0; i < 40 && !html; i++) {
    await delay(60)
    html = await fetch(origin)
      .then((r) => r.text())
      .catch(() => null)
  }
  assert.match(html, /zz-seed-helper/)
  assert.doesNotMatch(html, /test-key-/)
  const send = (path, body, source = origin) =>
    fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { origin: source, authorization: 'Bearer same-origin' },
      body: JSON.stringify(body),
    })
  const messages = [
    { role: 'system', content: '分镜' },
    { role: 'user', content: '青衣' },
  ]
  const route = 'seed/helper/chat/completions'
  assert.equal((await send(route, { model: 'main', messages })).status, 422)
  assert.equal((await send(route, { model: 'helper', messages }, 'https://invalid.example')).status, 403)
  assert.equal((await send(route, { model: 'helper', messages: [] })).status, 422)
  assert.equal(calls.length, 0)
  for (const [path, model] of [
    ['chat/completions', 'main'],
    [route, 'helper'],
    ['seed/image/images/generations', 'image'],
    ['seed/audio/audio/speech', 'audio'],
    ['seed/video/videos', 'video'],
  ]) {
    const response = await send(path, { model, messages, prompt: '青衣', input: '青衣', tools: [{}], n: 10 })
    assert.equal(response.status, 200)
    await response.arrayBuffer()
    assert.equal(calls.at(-1).auth, 'Bearer test-key-' + model)
  }
  assert.equal(calls[1].body.tools, undefined)
  assert.equal(calls[2].body.n, 1)
  assert.deepEqual(
    calls.slice(-3).map((x) => x.path),
    ['/video', '/video/video_1', '/video/video_1/content'],
  )
  console.log('seed proxy OK')
} finally {
  child.kill()
  api.close()
}
