// Inside the widget iframe. No polling or synthetic actions.
function widgetFeedback(root) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const running = new Map()
  let frame = 0
  let settle = 0
  const own = '[data-zz-motion="off"],.zz-stage,.zz-interactive'
  const controls = 'button,input,textarea,select,summary,a,[contenteditable],canvas,svg,video'
  function stop() {
    cancelAnimationFrame(frame)
    clearTimeout(settle)
    for (const animation of running.values()) animation.cancel()
    running.clear()
  }
  reduced.addEventListener?.('change',stop)
  function play(el,frames) {
    const animation = el.animate(frames,{
      id:'zz-feedback',duration:150,easing:'cubic-bezier(0,0,.2,1)'
    })
    running.set(el,animation)
    animation.onfinish = animation.oncancel = () => {
      if (running.get(el) === animation) running.delete(el)
    }
  }
  // Individual scale leaves the original positioning transform intact.
  // Only acknowledge a genuine face change or a target that actually moved.
  function respond(el,turn) {
    if (reduced.matches || !el.animate || !el.getAnimations || !root.contains(el) || el.closest(own)) return
    running.get(el)?.cancel()
    const css = getComputedStyle(el)
    if (css.animationName!=='none' || css.scale!=='none' ||
        el.getAnimations().some(a=>!a.transitionProperty || /^(scale|transform)$/.test(a.transitionProperty))) return
    play(el,turn ? [{scale:'1'},{scale:'.86 1',offset:.35},{scale:'1'}] : [{scale:'.78'},{scale:'1'}])
  }
  function enter(el, x, y) {
    if (reduced.matches || !el.animate || !el.getAnimations || !root.contains(el) || el.closest(own) ||
        el.matches(controls) || el.querySelector(controls) || !el.getClientRects().length) return
    // Don't stack effects on top of an authored transform, transition or animation.
    running.get(el)?.cancel()
    const css = getComputedStyle(el)
    if (css.animationName !== 'none' || css.transitionDuration !== '0s' ||
        css.transform !== 'none' || css.translate !== 'none' || el.getAnimations().length) return
    const opacity = Number(css.opacity)
    const start = {opacity:opacity * (el.matches('[data-zz-result],[data-zz-value],[data-zz-readout-block],[data-zz-answer]') ? .8 : .55)}
    const end = {opacity}
    if (css.display !== 'inline' && (x || y)) {
      start.translate = x + 'px ' + y + 'px'
      end.translate = '0px 0px'
    }
    play(el,[start,end])
  }
  function beforeChange(control) {
    cancelAnimationFrame(frame)
    clearTimeout(settle)
    if (reduced.matches || control.closest(own)) return
    // Custom checkmarks with a CSS transition can only interpolate when
    // the mark survives the click. If the script rebuilt the label instead,
    // give just its replacement a brief press response, not the whole list.
    const label = control.type==='checkbox' && control.closest('label')
    const mark = label && control.nextElementSibling
    if (mark?.matches?.('i,span,b') && !mark.textContent.trim() && label.children.length===3 &&
        getComputedStyle(control).opacity==='0' && getComputedStyle(mark).transitionDuration!=='0s') {
      const list = label.parentElement
      const index = Array.prototype.indexOf.call(list.children,label)
      const title = label.textContent.trim()
      const checked = control.checked
      frame = requestAnimationFrame(()=>{
        const next = list.children[index]
        const box = next?.querySelector(':scope > input[type=checkbox]')
        const replacement = box?.nextElementSibling
        if (!label.isConnected && box?.checked===checked && replacement?.tagName===mark.tagName &&
            next.textContent.trim()===title) respond(replacement,false)
      })
      return
    }
    const task = control.closest('[data-zz-task]')
    if (task && control.type==='checkbox') {
      // Some lists replace every node on change. Find the same item, not
      // the row that slid underneath it when it was removed or sorted.
      const list = task.parentElement
      const index = Array.prototype.indexOf.call(list.children,task)
      const name = task.children[1].textContent
      const checked = control.checked
      frame = requestAnimationFrame(()=>{
        const item = list.children[index]
        if (item?.hasAttribute('data-zz-task') && item.children[1]?.textContent===name &&
            item.firstElementChild?.checked===checked) respond(item.firstElementChild,false)
      })
      return
    }
    if (control.hasAttribute('data-zz-target')) {
      const {left,top} = control.style
      frame = requestAnimationFrame(()=>{
        frame = 0
        if (left !== control.style.left || top !== control.style.top) respond(control,false)
      })
      return
    }
    const row = control.closest('[data-zz-switch],[data-zz-choice]')
    const active = row?.querySelector('[data-zz-current]')
    if (active === control) return
    const id = control.getAttribute('aria-controls')
    const linked = id && document.getElementById(id)
    const panel = row && (linked || row.nextElementSibling)
    const targets = panel ? [panel] : Array.from(root.querySelectorAll('output,[data-zz-value],[data-zz-live-lines],[data-zz-readout-block],[data-zz-result]:not(:has(output)),[role=status]:not(:has(output,[data-zz-value]))'))
    // A free-form control can point to a caption anywhere in the artwork.
    // Respect that link without turning the controls into a tab strip.
    if (!panel && linked && root.contains(linked) && !linked.children.length && !targets.includes(linked) &&
        !targets.some(el=>el.contains(linked))) targets.push(linked)
    const options = control.closest('[data-zz-options]')
    const symbols = control.closest('[data-zz-symbols]')
    const chip = control.matches('[data-zz-picks] input[type=checkbox]') && control.nextElementSibling
    const previous = (options || symbols) && getComputedStyle(control).backgroundColor
    const group = control.parentElement
    const from = active || (control.matches('button[aria-pressed=false]') &&
      group.querySelectorAll(':scope > button[aria-pressed=true]').length===1 &&
      group.querySelector(':scope > button[aria-pressed=true]'))
    const other = symbols && Array.from(symbols.children).filter(b=>getComputedStyle(b).backgroundColor!==previous)
    const origin = from || (other?.length===1 && other[0])
    let dx = 0, dy = 0
    if (origin) {
      const a = origin.getBoundingClientRect(), b = control.getBoundingClientRect()
      const x = b.left-a.left+(b.width-a.width)/2
      const y = b.top-a.top+(b.height-a.height)/2
      if (Math.abs(y)>Math.abs(x)) dy = Math.sign(y)*4
      else dx = Math.sign(x)*5
    }
    const changes = []
    for (const target of targets) {
      if (target.hasAttribute('data-zz-live-lines')) {
        changes.push([target,Array.from(target.children).slice(0,8).map(el=>el.textContent)])
        continue
      }
      if (!target.matches('div,p,blockquote,article,section,output,[role="tabpanel"],[role=status],[data-zz-value],figcaption') ||
          target.childElementCount > 4 || target.closest(own) || target.matches('[role=alert],[aria-live=assertive]')) continue
      changes.push([target,target.textContent])
    }
    function acknowledge() {
      frame = 0
      if (chip && control.checked && root.contains(chip) && chip.getAnimations && chip.animate &&
          !chip.getAnimations().length && getComputedStyle(chip).scale==='none') {
        play(chip,[{scale:'.96'},{scale:'1.025',offset:.7},{scale:'1'}])
      }
      if (symbols?.getAttribute('data-zz-symbols')==='glyph' && root.contains(control) && control.firstElementChild &&
          getComputedStyle(control).backgroundColor!==previous) respond(control.firstElementChild,false)
      // The choice itself settles even if both choices have the same
      // explanation. Never animate a repeat tap or replace an authored press.
      if ((options || symbols?.getAttribute('data-zz-symbols')==='legend') && root.contains(control) && control.animate && control.getAnimations &&
          getComputedStyle(control).backgroundColor!==previous && getComputedStyle(control).scale==='none' &&
          !control.getAnimations().some(a=>!a.transitionProperty || /^(scale|transform)$/.test(a.transitionProperty))) {
        play(control,[{scale:'.98'},{scale:'1.012',offset:.65},{scale:'1'}])
      }
      for (const [target,before] of changes) {
        if (Array.isArray(before)) {
          Array.from(target.children).slice(0,8).forEach((line,i)=>{
            const value = line.querySelector(':scope > span:first-child:has(+ button:last-child)')
            if (value && before[i]!==line.textContent) enter(value,4,0)
          })
          continue
        }
        const after = target.textContent
        if (after === before || !after.trim() || after.length>400) continue
        const metric = target.hasAttribute('data-zz-value')
        if (metric && target.parentElement?.getAnimations?.().length) continue
        const readout = target.matches('[data-zz-readout-block],[data-zz-answer]')
        const lift = readout || target.matches('figcaption,[role=status]') ? 2 : metric || target.hasAttribute('data-zz-result') ? 3 : 0
        enter(target,dx,dy || (dx ? 0 : lift))
      }
    }
    if (!changes.length && !options && !symbols && !chip) return
    // Calculators still update synchronously. Only the cue waits until
    // the user pauses typing, rather than pulsing on every decimal digit.
    if (control.matches('textarea,input:not([type="checkbox"],[type="radio"])')) {
      settle = setTimeout(acknowledge,140)
    } else frame = requestAnimationFrame(acknowledge)
  }
  function open(detail) {
    const body = detail.querySelector(':scope > :is(p,div,ul,ol,section,blockquote)')
    if (body) enter(body,0,4)
  }
  return {beforeChange,open,stop,respond,enter}
}

// Read plain minute presets only when an adjacent MM:SS display confirms
// the selection. No second timer, tick observer or script replacement.
function watchPresetClocks(root,feedback,cleanup) {
  for (const first of root.querySelectorAll('button[data-min]:first-child,button[data-minutes]:first-child')) {
    const presets = first.parentElement
    const clock = presets.previousElementSibling
    const panel = presets.parentElement
    const choices = Array.from(presets.children)
    const action = presets.nextElementSibling
    if (!clock?.matches('div,output,time') || panel.closest('[data-zz-motion="off"],.zz-interactive,.zz-stage,form') ||
        panel.querySelector('[data-zz-send],[data-zz-motion="off"],canvas,svg') ||
        choices.length<2 || choices.length>5 || !choices.every(b=>
          b.matches('button:not([aria-pressed],[aria-current],[role],[disabled])') && !b.children.length &&
          /^[1-9]\d{0,2}$/.test(b.dataset.min || b.dataset.minutes) &&
          getComputedStyle(b).backgroundColor==='rgb(255, 255, 255)')) continue
    // A duration field paired with a start time has no running clock.
    // Reflect changes to the actual input, including manual overrides.
    if (clock.matches('[data-zz-equation="time"]') && action?.matches('output[data-zz-answer]')) {
      const field = clock.querySelector('input[type=number]')
      const sync = ()=>{
        for (const b of choices) {
          const value = Number(b.dataset.min || b.dataset.minutes)
          if (field.valueAsNumber===value) b.setAttribute('aria-current','true')
          else b.removeAttribute('aria-current')
        }
      }
      presets.setAttribute('data-zz-duration','')
      sync()
      panel.addEventListener('click',sync)
      field.addEventListener('input',sync)
      cleanup(()=>{panel.removeEventListener('click',sync);field.removeEventListener('input',sync)})
      continue
    }
    if (clock.children.length || !action?.matches('button')) continue
    function match() {
      const minutes = /^(\d{1,3}):00$/.exec(clock.textContent.trim())
      return minutes && choices.find(b=>Number(b.dataset.min || b.dataset.minutes)===Number(minutes[1]))
    }
    const initial = match()
    if (!initial) continue
    presets.setAttribute('data-zz-presets','')
    initial.setAttribute('aria-current','true')
    const hint = panel.lastElementChild
    function afterPress(e) {
      const button = e.target.closest('button')
      if (!button || !e.isTrusted) return
      const chosen = match()
      if (button!==action && chosen && !chosen.hasAttribute('aria-current')) {
        for (const b of choices) b.removeAttribute('aria-current')
        chosen.setAttribute('aria-current','true')
        feedback.enter(clock,0,3)
      }
      // Some scripts change Pause to Resume but leave the old running
      // caption. Hide only a provably stale hint, not custom instructions.
      if (hint===clock || !hint.matches('div,p,small') || hint.children.length) return
      const stale = /^(继续|继续计时|resume)$/i.test(action.textContent.trim()) &&
        /^(专注中|倒计时中|计时中|running|in progress)$/i.test(hint.textContent.trim())
      hint.toggleAttribute('data-zz-stale',stale)
    }
    panel.addEventListener('click',afterPress)
    cleanup(()=>panel.removeEventListener('click',afterPress))
  }
}
