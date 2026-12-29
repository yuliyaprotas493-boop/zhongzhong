// Enhance simple, already authored form layouts in the iframe. No field
// values leave the widget and no competing calculator or list model is kept.
function prepareWidgetFields(root,title,feedback,cleanup) {
  const controls = 'input:not([type="hidden"]),select,textarea'
  const skip = '[data-zz-motion="off"],.zz-stage,.zz-interactive,.zz-layers'
  const fields = Array.from(root.querySelectorAll(controls)).filter(el=>!el.closest(skip))
  if (!fields.length) return
  let serial = 0
  function nameOf(el) {
    if (!el.id) {
      let id
      do { id = 'zz-field-' + (++serial) } while (document.getElementById(id))
      el.id = id
    }
    return el.id
  }
  // A lone adjacent caption is safe to associate; never guess between
  // multiple controls or override an existing for/id connection.
  for (const field of fields) {
    const caption = field.previousElementSibling
    if (field.type==='range' && caption?.matches('label:not([for])') &&
        caption.children.length===1 && caption.firstElementChild.matches('output') &&
        !field.labels?.length && !field.matches('[aria-label],[aria-labelledby]')) {
      field.setAttribute('aria-labelledby',nameOf(caption))
    }
    if (caption?.matches('label:not([for])') && !caption.control && !field.labels?.length &&
        field.parentElement.children.length===2 && !caption.children.length) {
      caption.htmlFor = nameOf(field)
    }
  }
  prepareCheckGroups(root,skip)
  prepareRanges(fields,cleanup)
  // Only collapse an extra neutral frame if it's the sole surface. Leave
  // custom palettes, multiple sections, images and drawings intact.
  let shell = root
  for (let i=0;i<3;i++) {
    const content = Array.from(shell.children).filter(c=>!c.matches('script,style,template'))
    if (content.length!==1 || !content[0].matches('div,section,form,article')) break
    shell = content[0]
  }
  if (shell===root || shell.closest(skip) || shell.querySelector(skip) || !fields.every(f=>shell.contains(f)) ||
      shell.querySelector('svg,canvas,video,img,textarea,fieldset,[data-zz-send]')) return
  const style = getComputedStyle(shell)
  const heading = shell.firstElementChild
  if (!heading?.matches('strong,b,h2,h3,h4') || heading.children.length ||
      style.backgroundColor!=='rgb(255, 255, 255)' || style.backgroundImage!=='none' ||
      style.borderTopStyle!=='solid' || parseFloat(style.borderTopWidth)>1.5 ||
      style.boxShadow!=='none' || !['block','flow-root'].includes(style.display)) {
    // A custom sheet can also have plain task rows. Enhance just the
    // checkbox targets, not the composition, palette or title.
    if (shell.querySelector('input[type=checkbox] + span + button'))
      prepareTaskRows(shell,skip,nameOf,feedback,cleanup)
    return
  }
  shell.setAttribute('data-zz-fields','')
  const normalize = s=>s.replace(/[^\p{L}\p{N}]/gu,'').toLowerCase()
  const short = normalize(heading.textContent)
  if (short.length>=2 && normalize(String(title || '')).includes(short)) heading.setAttribute('data-zz-repeat','')

  const last = shell.lastElementChild
  if (last.matches('div,p,output,section') && !last.querySelector('a,button,input,select,textarea,[contenteditable]') &&
      getComputedStyle(last).backgroundColor!=='rgba(0, 0, 0, 0)' && !last.closest(skip)) {
    last.setAttribute('data-zz-result','')
  }
  for (const grid of shell.children) {
    if (![2,4].includes(grid.children.length) || getComputedStyle(grid).display!=='grid') continue
    const parts = Array.from(grid.children)
    const pairs = parts.every(p=>p.children.length===2 && p.firstElementChild.matches('label') &&
      p.lastElementChild.matches('input[type="number"],input[type="time"],input[type="text"],input:not([type])') &&
      p.firstElementChild.textContent.trim().length<=12)
    const conversion = parts.length===2 && grid.querySelector(':scope > select') && grid.querySelector(':scope > input[type="number"]')
    if (!conversion && !(pairs && grid.querySelector('input[type="number"],input[type="time"]'))) continue
    if (parts.some(p=>p.style.gridArea || p.closest(skip))) continue
    grid.setAttribute('data-zz-columns',grid.querySelector('input[type="time"]')?'time':'short')
  }
  // Secondary controls already styled as a pair can keep their colors
  // without competing with the main action. Never infer priority by text.
  for (const group of shell.querySelectorAll(':scope > div:has(> button.secondary + button.secondary)')) {
    if (group.children.length!==2 || getComputedStyle(group).display!=='flex') continue
    if (Array.from(group.children).every(b=>{
      const css = getComputedStyle(b)
      const pale = css.backgroundColor.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
      return pale && pale.slice(1).every(channel=>Number(channel)>=230) && !b.children.length &&
        b.textContent.trim().length<=10 && !b.matches('[aria-pressed],[aria-selected],[role]') &&
        !b.style.background && css.backgroundImage==='none'
    })) group.setAttribute('data-zz-secondary','')
  }
  prepareTaskRows(shell,skip,nameOf,feedback,cleanup)
}

// Recognize plain checkbox / text / action rows even when an authored
// script recreates the entire list. Preserve original nodes and handlers.
function prepareTaskRows(shell,skip,nameOf,feedback,cleanup) {
  function task(row) {
    if (!row?.matches?.('div,li') || row.children.length!==3 || row.closest(skip) ||
        !row.firstElementChild.matches('input[type="checkbox"]:not(.zz-switch)') ||
        !row.children[1].matches('span:not([onclick],[role],[contenteditable])') ||
        row.children[1].children.length || !row.lastElementChild.matches('button') ||
        getComputedStyle(row).display!=='flex') return
    const input = row.firstElementChild
    const css = getComputedStyle(input)
    if (input.labels?.length || input.hasAttribute('role') || row.matches('[onclick],[role]') ||
        getComputedStyle(row).flexDirection!=='row' || css.appearance==='none' || css.opacity==='0' ||
        getComputedStyle(row.children[1]).cursor==='pointer') return
    if (!shell.hasAttribute('data-zz-fields') && css.accentColor && css.accentColor!=='auto')
      row.style.setProperty('--zz-on',css.accentColor)
    row.setAttribute('data-zz-task','')
    for (const el of [input,row.lastElementChild]) {
      if (!el.hasAttribute('aria-describedby')) el.setAttribute('aria-describedby',nameOf(row.children[1]))
    }
    return true
  }
  if (!shell.querySelector('button')) return
  for (const input of shell.querySelectorAll('input[type="checkbox"]')) task(input.parentElement)
  const changes = new MutationObserver(records=>{
    const removed = new Map()
    for (const r of records) for (const row of r.removedNodes) {
      if (!row.hasAttribute?.('data-zz-task')) continue
      if (!removed.has(r.target)) removed.set(r.target,new Map())
      const prior = removed.get(r.target)
      const text = row.children[1]?.textContent
      prior.set(text,(prior.get(text) || 0)+1)
    }
    for (const r of records) for (const row of r.addedNodes) {
      if (!task(row)) continue
      const prior = removed.get(r.target)
      const text = row.children[1].textContent
      const seen = prior?.get(text) || 0
      if (seen) prior.set(text,seen-1)
      // A full-list rebuild isn't a fresh entrance for every item. Keep
      // the author's one-shot entrance for additions, not surviving rows.
      if (seen || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const a of row.getAnimations?.() || []) {
          const timing = a.effect?.getComputedTiming()
          if (a.animationName && timing?.iterations===1 && timing.endTime<=500) a.finish()
        }
      } else if (getComputedStyle(row).animationName==='none') feedback.enter(row.children[1],0,3)
    }
  })
  changes.observe(shell,{childList:true,subtree:true})
  cleanup(()=>changes.disconnect())
}

// A single column of short, self-contained native labels. Never compress
// descriptions, authored multicolumn layouts or rows with another action.
function prepareCheckGroups(root,skip) {
  for (const first of root.querySelectorAll('label:first-child > input[type="checkbox"]:only-child')) {
    const grid = first.parentElement.parentElement
    if (grid.children.length<4 || grid.closest(skip) || grid.querySelector(skip)) continue
    const style = getComputedStyle(grid)
    if (style.display!=='grid' || style.gridTemplateColumns.split(' ').length!==1) continue
    const plain = Array.from(grid.children).every(label=>{
      const box = label.firstElementChild
      if (!label.matches('label') || !box?.matches('input:only-child[type="checkbox"]:not(.zz-switch,[role])') ||
          !label.textContent.trim() || label.textContent.trim().length>14 || label.style.gridArea) return false
      const css = getComputedStyle(label)
      return getComputedStyle(box).appearance==='auto' && css.display==='flex' && css.borderTopStyle==='solid' &&
        css.animationName==='none' && css.transitionDuration==='0s' && css.backgroundImage==='none'
    })
    if (plain) grid.setAttribute('data-zz-checks','')
  }
}

// Keep the native range (keyboard, touch, min/max/step). Paint its actual
// value in the same frame. Never animate from one numeric value to another.
function prepareRanges(fields,cleanup) {
  const groups = new Set(fields.filter(f=>f.type==='range').map(f=>f.parentElement))
  for (const group of groups) {
    const sliders = Array.from(group.querySelectorAll(':scope > input[type="range"]'))
    if (sliders.length<2 || sliders.some(s=>{
      const label = s.previousElementSibling
      const css = getComputedStyle(s)
      return !label?.matches('label:has(> output:only-child)') || !fields.includes(s) ||
        css.appearance!=='auto' || css.backgroundImage!=='none' || css.writingMode!=='horizontal-tb' ||
        css.direction!=='ltr' || css.animationName!=='none' || css.transitionDuration!=='0s'
    })) continue
    function paint() {
      for (const slider of sliders) {
        const min = Number(slider.min || 0), max = Number(slider.max || 100)
        const amount = (slider.valueAsNumber-min)/(max-min)
        if (!Number.isFinite(amount)) continue
        slider.style.setProperty('--zz-fill',Math.min(100,Math.max(0,amount*100))+'%')
      }
    }
    for (const slider of sliders) {
      slider.setAttribute('data-zz-range','')
      slider.previousElementSibling.setAttribute('data-zz-readout','')
    }
    paint()
    group.addEventListener('input',paint,true)
    // Also reflect an authored reset or preset that updates the readouts.
    const watch = new MutationObserver(paint)
    for (const s of sliders) {
      watch.observe(s.previousElementSibling,{subtree:true,childList:true,characterData:true})
      watch.observe(s,{attributeFilter:['value','min','max']})
    }
    cleanup(()=>{watch.disconnect();group.removeEventListener('input',paint,true)})
  }
}
