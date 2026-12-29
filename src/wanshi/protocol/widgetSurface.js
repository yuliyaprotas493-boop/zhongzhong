// The author already supplied a complete sheet. Only communicate whether
// a duplicate frame is needed, never HTML, style strings or field contents.
function authoredSurface(root,cleanup,title) {
  // Some generators put styles and the entire UI inside an unpainted div.
  // Look through it, but never merge siblings or unwrap actual content.
  function onlyPanel(parent) {
    const parts = Array.from(parent.childNodes).filter(n=>n.nodeType===1
      ? !n.matches('style,script,template') : n.nodeType===3 && n.data.trim())
    return parts.length===1 && parts[0].nodeType===1 ? parts[0] : null
  }
  let sheet = onlyPanel(root)
  for (let i=0;i<2 && sheet?.matches('div:not([role],[data-zz-motion],.zz-stage,.zz-interactive,.zz-layers)');i++) {
    const style = getComputedStyle(sheet)
    if (style.display!=='block' || style.backgroundColor!=='rgba(0, 0, 0, 0)' ||
        style.backgroundImage!=='none' || style.borderTopStyle!=='none' || style.boxShadow!=='none') break
    const next = onlyPanel(sheet)
    if (!next) break
    sheet = next
  }
  if (!sheet?.matches('article,section,div,form,main') ||
      sheet.matches('[data-zz-fields],[data-zz-motion="off"],.zz-stage,.zz-interactive') ||
      sheet.querySelector('details,canvas,video,[data-zz-send],.zz-stage,.zz-layers,[data-zz-motion="off"]')) return null
  const css = getComputedStyle(sheet)
  if (css.display==='grid' && css.backgroundColor==='rgba(0, 0, 0, 0)' && css.backgroundImage==='none' &&
      sheet.querySelectorAll('textarea').length===1 &&
      !sheet.querySelector('img,svg,[contenteditable],form,input[type=password],.zz-interactive')) {
    prepareWriting(sheet,cleanup)
  }
  const rgb = css.backgroundColor.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
  const inset = parseFloat(css.borderTopLeftRadius)>=8 && parseFloat(css.paddingTop)>=8
  // A borderless writing area sometimes already prints the exact outer
  // title. Don't suppress the host label for an unrelated heading.
  const paper = css.backgroundColor==='rgba(0, 0, 0, 0)' && css.display==='block' &&
    css.boxShadow==='none' && css.borderTopStyle==='none' && title &&
    sheet.querySelector(':scope > textarea:only-of-type') &&
    sheet.querySelector(':scope > :is(h1,h2,h3)')?.textContent.trim()===title.trim() &&
    !sheet.querySelector('img,svg,fieldset,form,select,input,[contenteditable]')
  if (css.backgroundImage!=='none' || (!paper && (!rgb || (!inset && css.borderTopStyle!=='solid'))) ||
      sheet.offsetWidth<Math.min(260,root.clientWidth*.85) || sheet.offsetHeight<120) return null
  const heading = Array.from(sheet.querySelectorAll('h1,h2,h3,h4,header,b,strong,p,div,span')).slice(0,24).find(el=>{
    if (el.children.length || !el.textContent.trim() || el.matches('[role=button],[onclick]')) return false
    const box = el.getBoundingClientRect()
    if (box.top>88 || box.height<16 || box.bottom>140) return false
    const text = getComputedStyle(el)
    return parseFloat(text.fontSize)>=19 && (el.matches('h1,h2,h3,h4') || Number(text.fontWeight)>=550)
  })
  if (!heading) return null
  const [,r,g,b] = (rgb || getComputedStyle(heading).color.match(/^rgb\((\d+), (\d+), (\d+)\)$/) || []).map(Number)
  // On transparent paper the sample is the ink, not the background.
  const darkSample = r*.2126+g*.7152+b*.0722<135
  const theme = (paper ? !darkSample : darkSample) ? 'dark' : 'light'
  if (paper) sheet.setAttribute('data-zz-paper','')
  sheet.setAttribute('data-zz-sheet',theme)
  // Some Windows CJK locales resolve the generic monospace to a narrow
  // bitmap face. Preserve the preferred font and add real local fallbacks.
  if (/^ui-monospace,.+,\s*monospace$/.test(css.fontFamily)) sheet.setAttribute('data-zz-mono','')
  tuneType(sheet,heading)
  const balances = []
  prepareReadouts(sheet,cleanup,balances)
  prepareDirectControls(sheet)
  return function placement() {
    if (!root.contains(sheet) || !sheet.contains(heading) || !heading.getClientRects().length) return ''
    // Off-screen frames may not get animation frames after the host removes
    // its outer frame. Recheck widths while servicing its size measurement.
    for (const balance of balances) balance()
    // A centered max-width sheet can stop under the button in portrait,
    // yet leave that same corner completely outside it in landscape.
    // Use the host-constrained content box, not the layout viewport
    // (which can be wider inside a mobile WebView).
    const panel = sheet.getBoundingClientRect()
    const bounds = root.getBoundingClientRect()
    if (panel.top>bounds.top+5 || panel.right<bounds.right-5) return 'framed'
    const edge = bounds.right-56
    // A real 44px hit target plus padding. A counter, action, image or
    // wrapped title in that corner keeps the toolbar in document flow.
    const hits = rect=>rect.top<58 && rect.right>edge && rect.bottom>0 && rect.width>0
    const range = document.createRange()
    const tree = document.createTreeWalker(sheet,NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    let count = 0
    for (let node=tree.nextNode(); node; node=tree.nextNode()) {
      if (++count>400) return 'framed'
      if (node.nodeType===Node.TEXT_NODE) {
        if (!node.data.trim() || node.parentElement.matches('script,style')) continue
        range.selectNodeContents(node)
        if (Array.from(range.getClientRects()).some(hits)) return 'framed'
      } else if (node.matches('input,label,button,a,select,textarea,svg,img,[role=button],[onclick],[tabindex],[contenteditable]') &&
          hits(node.getBoundingClientRect())) return 'framed'
    }
    return theme
  }
}

// Enhance the author's live text, rather than generating a substitute
// document. Only the original controls and script can change its contents.
function prepareWriting(sheet,cleanup) {
  const out = sheet.querySelector(':scope > output[aria-live=polite]:only-of-type')
  const results = sheet.querySelector(':scope > div[aria-live=polite]')
  if (!out && !results) return
  const field = sheet.querySelector('textarea')
  if (!field.labels?.length || getComputedStyle(field).writingMode!=='horizontal-tb') return
  sheet.setAttribute('data-zz-writing','')
  if (results && !out) {
    results.setAttribute('data-zz-live-lines','')
    return
  }
  const fields = []
  for (const row of sheet.children) {
    const items = Array.from(row.children)
    if (items.length===2 && getComputedStyle(row).display==='grid' &&
        items.every(el=>el.matches('label') && el.children.length===1 &&
          el.firstElementChild.matches('input:not([type]),input[type=text],select:not([multiple])'))) {
      row.setAttribute('data-zz-inline-fields','')
      fields.push(...items.map(el=>el.firstElementChild))
    }
    if (items.length>=2 && items.length<=4 && getComputedStyle(row).display==='flex' &&
        items.every(el=>el.matches('label') && el.children.length===1 && el.textContent.trim().length<=6 &&
          el.firstElementChild.matches('input[type=checkbox]:not([role])') &&
          getComputedStyle(el.firstElementChild).appearance==='auto')) row.setAttribute('data-zz-toggles','')
  }
  if (!fields.length || !window.CSS?.highlights || !window.Highlight || out.onclick || out.hasAttribute('tabindex')) return
  fields.push(field)
  // A highlight is a range, not injected HTML. It survives wrapping and
  // doesn't affect copy, the accessible text or the author's output.value.
  let links = []
  const name = 'zz-editable-value'
  function refresh() {
    links=[]
    CSS.highlights.delete(name)
    if (out.childNodes.length!==1 || out.firstChild.nodeType!==3 || out.textContent.length>1500) return
    const text = out.textContent
    const candidates = []
    for (const el of fields) {
      const value=(el.tagName==='SELECT' ? el.selectedOptions[0]?.text : el.value)?.trim()
      if (!value || value.length<2 || el.disabled || el.readOnly || !el.getClientRects().length) continue
      const start=text.indexOf(value)
      if (start<0 || start!==text.lastIndexOf(value)) continue
      candidates.push({el,start,end:start+value.length})
    }
    for (const c of candidates) {
      if (candidates.some(o=>o!==c && o.start<c.end && c.start<o.end)) continue
      const range = new Range()
      range.setStart(out.firstChild,c.start)
      range.setEnd(out.firstChild,c.end)
      links.push({range,el:c.el})
    }
    if (links.length) CSS.highlights.set(name,new Highlight(...links.map(l=>l.range)))
  }
  function edit(e) {
    if (!e.isTrusted || e.defaultPrevented || e.target!==out || !getSelection()?.isCollapsed) return
    const hit=links.find(l=>Array.from(l.range.getClientRects()).some(r=>
      e.clientX>=r.left && e.clientX<=r.right && e.clientY>=r.top && e.clientY<=r.bottom))
    if (!hit || !hit.el.isConnected || hit.el.disabled || hit.el.readOnly) return
    hit.el.focus()
    if (hit.el.tagName==='SELECT') {try {hit.el.showPicker?.()} catch { /* focused native picker */ }}
    else hit.el.select()
  }
  const changed = new MutationObserver(refresh)
  changed.observe(out,{subtree:true,childList:true,characterData:true})
  sheet.addEventListener('input',refresh)
  out.addEventListener('click',edit)
  cleanup(()=>{changed.disconnect();CSS.highlights.delete(name);sheet.removeEventListener('input',refresh);out.removeEventListener('click',edit)})
}

// Legacy replies often paint the answer in a plain block after the last
// control. Mark the actual node, never copy its value or intercept events.
function prepareReadouts(sheet,cleanup,balances) {
  if (sheet.querySelector('[contenteditable],.zz-interactive,.zz-stage')) return
  const inputs = Array.from(sheet.querySelectorAll('input:not([type=hidden]),select,textarea,button'))
    .filter(el=>el.getClientRects().length)
  if (!inputs.length) return
  const last = inputs[inputs.length-1]
  prepareEquations(sheet)
  if (!sheet.querySelector('output,[data-zz-value],[data-zz-result]')) {
    for (const block of sheet.children) {
      if (block.children.length || !block.matches('div,p') ||
          !(last.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING) ||
          block.matches('[onclick],[role=button],[tabindex],[hidden]')) continue
      const css = getComputedStyle(block)
      if (css.display!=='block' || parseFloat(css.paddingTop)<6 ||
          css.backgroundColor==='rgba(0, 0, 0, 0)' || css.backgroundImage!=='none') continue
      block.setAttribute('data-zz-readout-block','')
      break
    }
  }
  for (const row of sheet.querySelectorAll('div:has(> button:first-child)')) {
    const buttons = Array.from(row.children)
    const pressed = buttons.every(b=>b.matches('[aria-pressed=true],[aria-pressed=false]')) &&
      buttons.filter(b=>b.getAttribute('aria-pressed')==='true').length===1
    if (buttons.length<(pressed?2:3) || buttons.length>6 || row.matches('.zz-segment,[data-zz-filters]') ||
        (row.hasAttribute('role') && !(pressed && row.matches('[role=group]'))) ||
        !buttons.every(b=>b.matches('button:not([disabled],[hidden],[role])') && !b.children.length &&
          b.textContent.trim().length<=9 && parseFloat(getComputedStyle(b).borderRadius)>=20)) continue
    const css = getComputedStyle(row)
    if (css.display!=='flex' || (!pressed && css.flexWrap!=='wrap') || css.flexDirection!=='row') continue
    // A single contrasting fill distinguishes a choice strip from actions.
    const fills = buttons.map(b=>getComputedStyle(b).backgroundColor)
    if (!pressed && (new Set(fills).size!==2 || !fills.some(c=>fills.indexOf(c)===fills.lastIndexOf(c)))) continue
    const compact = pressed && buttons.length===2 && buttons.every(b=>b.textContent.trim().length<=2)
      && row.nextElementSibling?.hasAttribute('data-zz-answer') && row.parentElement===sheet
    row.setAttribute('data-zz-options',compact ? 'short' : '')
    if (css.flexWrap!=='wrap') continue
    let width = 0
    function balance() {
      if (!row.clientWidth || width===row.clientWidth) return
      width = row.clientWidth
      row.removeAttribute('data-zz-balance')
      const items = Array.from(row.children)
      if (items.length<3 || items.at(-1).offsetTop===items.at(-2).offsetTop) return
      // Leave a natural single line and intentional grids alone.
      if (items.length===3) row.setAttribute('data-zz-balance','compact')
      else if (items.length%2===0) row.setAttribute('data-zz-balance','paired')
    }
    balances.push(balance)
    balance()
    if (window.ResizeObserver) {
      // Changing the number of lines also changes the observed row height.
      // Never write during resize delivery, or the browser reports a loop.
      let frame = 0
      const observer = new ResizeObserver(()=>{
        if (width===row.clientWidth || frame) return
        frame = requestAnimationFrame(()=>{frame=0;balance()})
      })
      observer.observe(row)
      cleanup(()=>{observer.disconnect();cancelAnimationFrame(frame)})
    }
  }
}

// Keep the original controls, DOM order and handlers. Distinguish a symbol
// with a short legend from a text action, a checkbox or a drawn control.
function prepareDirectControls(sheet) {
  if (sheet.querySelector('[contenteditable],.zz-interactive,.zz-stage')) return
  for (const row of sheet.querySelectorAll('div:has(> button:first-child)')) {
    const items = Array.from(row.children)
    if (items.length<2 || items.length>12 || row.matches('[data-zz-options],.zz-segment,[role=tablist]') ||
        !items.every(b=>b.matches('button:not([hidden],[role],[data-zz-send],[disabled])'))) continue
    const css = getComputedStyle(row)
    if (css.display==='grid') {
      // Either the symbol or its legend may be the text node. Wrapping
      // it would break scripts that refer to the original childNodes.
      const symbol = /^\p{S}\uFE0F?$/u
      const kinds = items.map(b=>{
        const part = b.firstElementChild
        if (b.children.length!==1 || !part.matches('span,i,b') || part.children.length ||
            !['inline-flex','flex'].includes(getComputedStyle(b).display)) return ''
        const inside = part.textContent.trim(), outside = b.textContent.replace(part.textContent,'').trim()
        const wrapped = symbol.test(inside)
        const caption = wrapped ? outside : inside
        if ((!wrapped && !symbol.test(outside)) || !caption || caption.length>4 ||
            parseFloat(getComputedStyle(wrapped ? part : b).fontSize)<17) return ''
        return wrapped ? 'glyph' : 'legend'
      })
      if (kinds[0] && kinds.every(k=>k===kinds[0])) row.setAttribute('data-zz-symbols',kinds[0])
    }
    if (sheet.hasAttribute('data-zz-paper') && css.display==='flex' && css.flexDirection==='row' &&
        items.every(b=>!b.children.length && b.textContent.trim().length<=6 &&
          getComputedStyle(b).backgroundColor==='rgba(0, 0, 0, 0)')) row.setAttribute('data-zz-verbs','')
  }
  for (const row of sheet.querySelectorAll('fieldset > div')) {
    const css = getComputedStyle(row)
    if (css.display!=='flex' || css.flexWrap!=='wrap' || css.flexDirection!=='row' ||
        row.children.length<3 || row.children.length>12) continue
    if (Array.from(row.children).every(item=>{
      const box = item.firstElementChild, label = item.lastElementChild
      return item.children.length===2 && box.matches('input[type=checkbox]') &&
        getComputedStyle(box).opacity==='0' && label.matches('label') && label.control===box &&
        !label.children.length && label.textContent.trim().length<=8
    })) row.setAttribute('data-zz-picks','')
  }
}

// A mathematical operator is not a third input. Give the space back to
// the operands, especially the browser's indivisible localized date/time UI.
function prepareEquations(sheet) {
  const output = sheet.querySelector(':scope > output:only-of-type')
  if (!output || output.children.length) return
  for (const row of sheet.children) {
    const cells = Array.from(row.children)
    if (cells.length<2 || cells.length>3 || row.querySelectorAll('input').length!==2 ||
        row.querySelector('button,select,textarea,svg') || getComputedStyle(row).display!=='flex' ||
        getComputedStyle(row).flexDirection!=='row') continue
    const operator = cells.length===3 && cells[1]
    if (operator && (operator.children.length || !/^[+＋÷×−–/=:＝-]$/.test(operator.textContent.trim()))) continue
    const operands = [cells[0],cells.at(-1)]
    if (!operands.every(cell=>cell.matches('div,label') &&
        cell.querySelector(':scope > input:is([type=number],[type=date],[type=time])') &&
        cell.textContent.trim().length<=16)) continue
    const native = row.querySelector('input[type=date],input[type=time]')
    if (!row.querySelector('input[type=number]') || (!native && !operator)) continue
    row.setAttribute('data-zz-equation',native?.type || 'numeric')
    if (operator) operator.setAttribute('data-zz-operator','')
    output.setAttribute('data-zz-answer','')
    if (getComputedStyle(sheet).display==='block' && getComputedStyle(sheet).containerType==='normal' &&
        sheet.offsetWidth>=sheet.parentElement.clientWidth-2) {
      sheet.setAttribute('data-zz-measure','')
      const heading = row.previousElementSibling
      if (heading?.matches('h1,h2,h3') && !heading.children.length && heading.textContent.trim().length>=8 &&
          parseFloat(getComputedStyle(heading).fontSize)>24) heading.setAttribute('data-zz-long-title','')
    }
  }
}

// Adapt existing typographic relationships. No invented captions, content
// order, fonts on illustrations or assumptions about the subject of a tool.
function tuneType(sheet,heading) {
  if (sheet.querySelector('[contenteditable]')) return
  const mast = heading.parentElement
  const kicker = heading.previousElementSibling
  const caption = kicker?.textContent.trim()
  if (kicker?.matches('div,small,span,p') && !kicker.children.length && /^[A-Z][A-Z '’&.-]{2,23}$/.test(caption) &&
      heading.textContent.trim().length<=10 && getComputedStyle(mast).display==='block') {
    kicker.setAttribute('data-zz-kicker','')
    heading.setAttribute('data-zz-headline','')
    // An unboxed short title and a two-word overline can sit side by side.
    if (mast===sheet && heading.textContent.trim().length<=5 && !heading.style.fontFamily &&
        caption.includes(' ') && caption.split(' ').every(w=>w.length<=8) &&
        getComputedStyle(sheet).direction==='ltr' && sheet.querySelector('[data-zz-task]')) {
      sheet.setAttribute('data-zz-mast','')
    }
    const counter = mast.nextElementSibling
    if (mast!==sheet && counter && !counter.children.length && /^\d{1,2}\s*\/\s*\d{1,2}$/.test(counter.textContent.trim()) &&
        getComputedStyle(mast.parentElement).display==='flex') {
      counter.setAttribute('data-zz-tally','')
      sheet.setAttribute('data-zz-index','')
    }
  }
  const rows = sheet.querySelector('[data-zz-task]')?.parentElement
  const filters = rows?.previousElementSibling
  if (filters && filters.children.length>=2 && filters.children.length<=4 &&
      getComputedStyle(filters).display==='flex' && getComputedStyle(filters).flexDirection==='row' &&
      Array.from(filters.children).every(b=>b.matches('button') && !b.children.length &&
        b.textContent.trim().length<=3 && parseFloat(getComputedStyle(b).borderRadius)>20)) {
    filters.setAttribute('data-zz-filters','')
  }
  if (!sheet.hasAttribute('data-zz-mono')) return
  for (const block of sheet.children) {
    if (block.children.length===2 && getComputedStyle(block).display==='grid' &&
        block.querySelectorAll(':scope > div > input[type=number]').length===2 &&
        block.querySelector(':scope > div:last-child > input[min="1"]')) block.setAttribute('data-zz-numbers','')
    if (block.children.length!==3 || !block.firstElementChild.matches('span,small') ||
        !block.children[1].matches('strong,b,output') || !block.lastElementChild.matches('div,p,small') ||
        !/^\p{Sc}\s*\d/u.test(block.children[1].textContent.trim()) ||
        Array.from(block.children).some(el=>el.children.length) || getComputedStyle(block).display!=='block') continue
    block.setAttribute('data-zz-total','')
    block.children[1].setAttribute('data-zz-value','')
  }
}
