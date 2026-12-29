// Optional first-input start for real-time challenges. Run the original
// scripts in capture phase so their handlers receive the user's actual event.
// No proxy timers, replayed clicks or second copy of the game state.
function startWidget(root, scripts, run, cleanup) {
  if (!scripts.length || root.querySelector('form,[data-zz-send],[data-zz-start="auto"]') ||
      scripts.some(s=>s.src || s.type==='module')) return run(scripts)

  const explicit = root.querySelector('[data-zz-start="press"]')
  if (!explicit && root.querySelector('canvas,video,audio,input,select,textarea,.zz-stage,.zz-interactive')) return run(scripts)
  const buttons = Array.from(root.querySelectorAll('button:enabled')).filter(b=>b.getClientRects().length)
  if (!buttons.length) return run(scripts)
  const hold = buttons.find(b=>/^(按住|长按|hold\b)/i.test(b.innerText.trim()))
  const timed = /(?:\d+\s*秒内|倒计时|剩余时间|seconds? left\b)/i.test(root.innerText)
  const loop = scripts.some(s=>/\b(?:setInterval|requestAnimationFrame)\s*\(/.test(s.textContent))
  const token = timed && buttons.find(b=>{
    const css = getComputedStyle(b)
    return !b.childElementCount && b.innerText.trim().length <= 2 &&
      css.position === 'absolute' && css.backgroundColor === 'rgba(0, 0, 0, 0)'
  })
  if (!explicit && !(loop && (token || (hold && buttons.length===1)))) return run(scripts)
  if (token) token.setAttribute('data-zz-target','')
  if (hold) hold.setAttribute('data-zz-hold','')
  const events = ['pointerdown','click','keydown']
  function remove() {
    for (const type of events) root.removeEventListener(type,begin,true)
  }
  function begin(e) {
    if (!e.isTrusted || !(e.target instanceof Element)) return
    const button = e.target.closest('button:enabled')
    if (!button || (e.type==='keydown' && !['Enter',' '].includes(e.key))) return
    // For a moving click target, don't move it out from under the finger
    // between down and up. A hold, on the other hand, needs its first down.
    if (e.type==='pointerdown' && (e.button!==0 || (!explicit && button!==hold))) return
    remove()
    run(scripts)
  }
  for (const type of events) root.addEventListener(type,begin,true)
  cleanup(remove)
}

// In some grids a text glyph is concealed with transparent ink and a
// pseudo-element is its visible back. Don't let the hidden glyph take up
// half of the flex row. Mark the grid so reshuffling can replace its tiles.
function alignHiddenFaces(root, feedback, cleanup) {
  for (const first of root.querySelectorAll('button:first-child')) {
    const grid = first.parentElement
    if (grid.children.length < 4 || grid.closest('[data-zz-motion="off"]') ||
        getComputedStyle(grid).display !== 'grid' || grid.querySelector(':scope > :not(button)')) continue
    if (first.childElementCount || getComputedStyle(first).color !== 'rgba(0, 0, 0, 0)') continue
    const face = getComputedStyle(first,'::after')
    if (face.position!=='static' || ['none','normal','""'].includes(face.content)) continue
    grid.setAttribute('data-zz-faces','')
    const covered = new WeakMap()
    const labels = new WeakMap()
    function sync() {
      Array.from(grid.children).forEach((tile,index)=>{
        if (tile.tagName!=='BUTTON') return
        const back = getComputedStyle(tile,'::after')
        const hidden = back.display!=='none' && back.visibility!=='hidden' &&
          !['none','normal','""'].includes(back.content)
        if (covered.has(tile) && covered.get(tile)!==hidden) feedback.respond(tile,true)
        covered.set(tile,hidden)
        // Transparent glyphs otherwise disclose the answer to screen readers.
        // Restore the original accessible name on reveal. Never replace an
        // authored label, including one assigned after the first paint.
        if (hidden && !tile.matches('[aria-label],[aria-labelledby]')) {
          const label = '第' + (index+1) + '张，未翻开'
          labels.set(tile,label)
          tile.setAttribute('aria-label',label)
        } else if (!hidden && labels.has(tile)) {
          if (tile.getAttribute('aria-label')===labels.get(tile)) tile.removeAttribute('aria-label')
          labels.delete(tile)
        }
      })
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(grid,{childList:true,subtree:true,attributeFilter:['class','style','disabled']})
    cleanup(()=>observer.disconnect())
  }
}
