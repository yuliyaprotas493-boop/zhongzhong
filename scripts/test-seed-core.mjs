import { execFileSync } from 'node:child_process'
import puppeteer from 'puppeteer-core'
import assert from 'node:assert/strict'
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/chromium',
  args: ['--no-sandbox'],
})
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(14000)
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  page.on('pageerror', (e) => console.error('page', e.message.slice(0, 200)))
  const base = process.env.TEST_ORIGIN || 'http://127.0.0.1:5173'
  await page.goto(base, { waitUntil: 'networkidle2' })
  assert.ok(
    await page.evaluate(async () => {
      const s = await import('/src/wanshi/core/storage.ts')
      const t = await import('/src/wanshi/types.ts')
      const cfg = await import('/src/wanshi/text/defaultCfg.ts')
      await s.bootSaves()
      s.loadApis(cfg.DEFAULT_CFG, cfg.DEFAULT_CFG_GEMINI)
      for (const [name, model] of [
        ['种子辅助', 'helper'],
        ['种子绘图', 'image'],
        ['种子音频', 'audio'],
        ['种子视频', 'video'],
        ['主笔', 'main'],
      ]) {
        const p = s.saveApiProfile({
          name,
          model,
          enabled: true,
          url: location.origin + '/test/' + model,
          key: 'test-' + model,
          models: [{ id: model, enabled: true }],
        })
        if (!p.persisted) throw Error(name)
      }
      const { id, branchId } = s.newSlot('雨巷')
      sessionStorage.setItem('testOwner', JSON.stringify({ id, branchId }))
      const st = t.newGameState()
      st.phase = 'life'
      st.character = { 姓名: '顾言', 性别: '男' }
      st.messages = [
        { role: 'user', content: '去桥边' },
        { role: 'assistant', content: '[计] 经营 :: 旧计划 @助(画一张)\n暮色落在桥上。\n[摘要] 旧档隐私' },
      ]
      return s.saveStateConfirmed(st)
    }),
  )
  let turns = 0,
    helpers = 0,
    images = 0
  const results = []
  // Cover negative dispatch and isolate past timelines without any live provider.
  assert.ok(
    await page.evaluate(async () => {
      const { seedContext } = await import('/src/wanshi/core/storySeed.ts')
      const body = '[计] 经营 :: 旧物 @助(画一张)\n青衫与旧伞'
      const turn = { role: 'assistant', id: 'current', content: body }
      const state = {
        phase: 'life',
        timeline: { boundary: 0 },
        messages: [{ role: 'assistant', content: '前一轮旧事' }, turn],
      }
      const check = (patch) =>
        seedContext({ ...state, messages: [state.messages[0], { ...turn, ...patch }] }, 1)
      return (
        !check({ role: 'user' }) &&
        !check({ silent: true }) &&
        !check({ turnKind: 'meta' }) &&
        !check({ content: '正文中的引用\n' + body }) &&
        !check({ content: '[计] 经营 :: 旧物 @助(画一张)' }) &&
        check({})?.previous.length === 0 &&
        check({})?.scene === '青衫与旧伞'
      )
    }),
  )
  await page.setRequestInterception(true)
  page.on('request', async (req) => {
    if (!req.url().startsWith(base + '/test/')) return req.continue()
    const data = JSON.parse(req.postData())
    const model = data.model
    results.push({ model, auth: req.headers().authorization, body: JSON.stringify(data) })

    if (model === 'main' && results.length === 1) {
      const request = {
        index: 0,
        id: 'call_history',
        type: 'function',
        function: { name: 'read_history', arguments: '{"round":1}' },
      }
      const chunk = {
        choices: [
          { index: 0, delta: { role: 'assistant', tool_calls: [request] }, finish_reason: 'tool_calls' },
        ],
      }
      return req.respond({
        status: 200,
        contentType: 'text/event-stream',
        body: 'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n',
      })
    }
    if (model === 'audio' || model === 'video') {
      const audio = model === 'audio'
      const bytes = execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        audio ? 'anullsrc=r=24000:cl=mono' : 'color=c=gray:s=160x90:r=5',
        '-t',
        '0.4',
        '-f',
        audio ? 'mp3' : 'webm',
        'pipe:1',
      ])
      return req.respond({ status: 200, contentType: audio ? 'audio/mpeg' : 'video/webm', body: bytes })
    }
    if (model === 'main') {
      turns++
      const text =
        '[计] 经营 :: 重逢' +
        (turns === 3 || turns === 5
          ? ''
          : ' @助(' +
            ({ 6: '小游戏', 7: '人物卡', 8: '朗读', 9: '短片', 10: '可视化' }[turns] || '画一张') +
            ')') +
        '\n[计] 篇幅 :: 短\n[计] 人物 :: 阿宁\n[计] 主角所知 :: 隐藏计划\n阿宁穿着青衫，撑着修好的旧伞。第' +
        turns +
        '场雨落下来。\n[关系] 阿宁 :: 故人 :: 她把旧伞往你这边推了推。\n[摘要] 本轮隐私'
      const chunk = {
        choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      }
      return req.respond({
        status: 200,
        contentType: 'text/event-stream',
        body: 'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n',
      })
    }
    if (model === 'helper') {
      if (data.messages[0].content.includes('场外讨论'))
        return req.respond({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ choices: [{ message: { content: '场外专用回答' } }] }),
        })
      helpers++
      if (helpers === 3) return req.respond({ status: 503, body: 'unavailable' })
      return req.respond({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          choices: [
            {
              message: {
                content:
                  {
                    1: '@形(circle)\n青衫，撑着旧伞的阿宁。',
                    2: '@形(unknown)\n青衫，撑着旧伞的阿宁。',
                    9: '@形(semicircle)\n雨中撑伞。',
                    10:
                      '@形(triangle)\n' +
                      JSON.stringify({
                        title: '桥头重逢',
                        nodes: [
                          { label: '阿宁', text: '身穿青衫。' },
                          { label: '旧伞', text: '她推来的伞。' },
                          { label: '雨声', text: '桥上落雨。' },
                        ],
                      }),
                    6: JSON.stringify({
                      question: '什么衣服？',
                      options: ['青衫', '蓝袍', '黑衣'],
                      answer: 0,
                      explanation: '阿宁穿着青衫。',
                    }),
                    7: JSON.stringify({ name: '阿宁', details: [{ label: '衣着', text: '青衫' }] }),
                    8: '阿宁穿着青衫，撑着修好的旧伞。',
                  }[turns] || '青衫，撑着旧伞的阿宁。',
              },
            },
          ],
        }),
      })
    }
    images++
    const b64 = await page.evaluate((n) => {
      const c = document.createElement('canvas')
      c.width = n === 1 ? 500 : 320
      c.height = n === 1 ? 320 : 500
      const g = c.getContext('2d')
      g.fillStyle = n === 1 ? '#9eafa7' : '#cead8b'
      g.fillRect(0, 0, c.width, c.height)
      return c.toDataURL().split(',')[1]
    }, images)
    return req.respond({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ b64_json: b64 }] }),
    })
  })
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('textarea')
  assert.equal(turns + helpers + images, 0)
  await page.evaluate(async () => {
    const {activeSlot} = await import('/src/wanshi/core/storage.ts')
    const {seedRecords,changeSeed} = await import('/src/wanshi/core/seedStore.ts')
    const {deskKey} = await import('/src/wanshi/core/storySeed.ts')
    const {discuss,setPreference} = await import('/src/wanshi/core/seedDiscussion.ts')
    const {id, branchId} = activeSlot()
    const owner = deskKey(id,branchId,activeSlot().state)
    window.seedTest = {
      records:()=>seedRecords(id,branchId||''),
      state:()=>activeSlot().state,
      like:key=>changeSeed(key,{liked:true}),
      ask:text=>discuss(owner,activeSlot().state,text,new AbortController().signal),
      adopt:(id,text)=>setPreference(owner,id,text)
    }
  })
  const expected=['画一张','画一张',null,'failed',null,'小游戏','人物卡','朗读','短片','可视化']
  let note
  for (const [i,kind] of expected.entries()){
    await page.type('textarea','我走进雨里')
    await page.click('[aria-label="发送"]')
    await page.waitForFunction(n=>window.seedTest.state().messages.some(m=>m.content.includes('第'+n+'场雨')),{},i+1)
    if(kind)await page.waitForFunction(async count=>{
      const rows=await window.seedTest.records()
      return rows.length===count && rows.every(r=>r.state!=='pending')
    },{},expected.slice(0,i+1).filter(Boolean).length)
    const rows=await page.evaluate(()=>window.seedTest.records())
    assert.deepEqual(rows.sort((a,b)=>a.at-b.at).map(r=>r.state==='ready'?r.kind:r.state),expected.slice(0,i+1).filter(Boolean))
    if(i===0){
      assert.equal(rows[0].shape,'circle')
      await page.evaluate(key=>window.seedTest.like(key),rows[0].key)
    }
    if(i===1)assert.equal(rows[1].shape,undefined)
    if(i===3) {
      const desk=await page.evaluate(()=>window.seedTest.ask('我想让相逢更克制'))
      note=desk.history.at(-1)
      assert.match(results.at(-1).body,/第4场雨/)
    }
    if(i===4){
      assert.doesNotMatch(results.at(-1).body,/场外专用回答|相逢更克制/)
      assert.match(results.at(-1).body,/玩家反馈分/)
      await page.evaluate(n=>window.seedTest.adopt(n.id,n.question),note)
      await page.evaluate(()=>window.seedTest.ask('刚刚发生了什么'))
      assert.match(results.at(-1).body,/第5场雨/)
    }
    if(i===5){
      const main=results.filter(r=>r.model==='main').at(-1)
      assert.match(main.body,/相逢更克制/)
      assert.doesNotMatch(main.body,/场外专用回答/)
      const desk=await page.evaluate(n=>window.seedTest.adopt(n.id,''),note)
      assert.equal(desk.adopted.length,0)
    }
    if(i===6)assert.doesNotMatch(results.filter(r=>r.model==='main').at(-1).body,/相逢更克制/)
    if(i===9)assert.equal(rows.at(-1).shape,'triangle')
    await new Promise(r=>setTimeout(r,550))
  }
  assert.ok(!results.some(r=>r.model==='image' && /@形/.test(r.body)))
  assert.deepEqual([turns, helpers, images], [10, 8, 2])
  for (const { model, body, auth } of results) {
    assert.equal(auth, 'Bearer test-' + model)
    if (model === 'main') assert.match(body, /值得留画/)
    if (model === 'helper') {
      assert.match(body, /青衫/)
      assert.doesNotMatch(body, /旧档隐私|本轮隐私|隐藏计划|旧计划|@助|test-main|\[关系\]/)
    }
  }
  assert.ok(JSON.parse(results[0].body).tools.some((t) => t.function.name === 'read_history'))
  assert.ok(
    JSON.parse(results[1].body).messages.some((m) => m.role === 'tool' && m.content.includes('暮色落在桥上')),
  )
  assert.ok(
    await page.evaluate(async () => {
      const s = await import('/src/wanshi/core/seedStore.ts')
      const key = (i) => ['test-trim', 'main', String(i)]
      for (let i = 0; i < 51; i++) {
        await s.claimSeed(key(i))
        await s.changeSeed(key(i), { liked: i === 0 }, new Blob(['test']))
      }
      await s.trimSeeds('test-trim', 'main')
      const records = await s.seedRecords('test-trim', 'main')
      const kept = await s.seedImage(key(0))
      const evicted = records.filter((x) => x.state === 'retired')
      const removed = evicted.length === 2 && !(await s.seedImage(evicted[0].key))
      await s.forgetSeeds('test-trim')
      return !!kept && removed && !(await s.seedRecords('test-trim', 'main')).length
    }),
  )
  const stress = await page.evaluate(async () => {
    const { seedContext } = await import('/src/wanshi/core/storySeed.ts')
    const { sceneEvidence } = await import('/src/wanshi/core/sceneLens.ts')
    const { newGameState } = await import('/src/wanshi/types.ts')
    const s = await import('/src/wanshi/core/seedStore.ts')
    const state = newGameState()
    state.phase = 'life'
    const start = performance.now()
    let dispatched = 0
    for (let round = 0; round < 1000; round++) {
      const body =
        round === 0
          ? '我替阿宁修好了那把油纸伞。'
          : round === 999
            ? '[计] 经营 :: 旧事 @助(人物卡)\n阿宁撑着油纸伞回来。'
            : '店小二送茶，第' + round + '天。'
      state.messages.push(
        { role: 'user', content: '继续' },
        { role: 'assistant', content: body, id: 'test' + round },
      )
      if (seedContext(state, state.messages.length - 1)) dispatched++
    }
    const evidence = sceneEvidence(state, '我替阿宁修好的油纸伞还在吗')
    const key = ['stress', 'main', 'book']
    for (let i = 0; i < 25; i++)
      await s.editDesk(key, (d) => {
        d.history.push({ id: String(i) })
        d.adopted.push({ id: String(i), text: String(i) })
      })
    const desk = await s.deskState(key)
    const claims = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => s.claimSeed(['stress', 'main', 'm' + i], '人物卡', 'same-scene')),
    )
    await s.forgetSeeds('stress')
    return {
      dispatched,
      recall: evidence.some((r) => r.摘录.includes('替阿宁修好')),
      history: desk.history.length,
      preferences: desk.adopted.length,
      claims: claims.filter((c) => c.status === 'fulfilled').length,
      ms: Math.round(performance.now() - start),
    }
  })
  const { ms, ...metrics } = stress
  console.log('1000 synthetic turns', stress)
  assert.deepEqual(metrics, { dispatched: 1, recall: true, history: 16, preferences: 8, claims: 1 })
  console.log('seed flow OK')
} finally {
  await browser.close()
}
