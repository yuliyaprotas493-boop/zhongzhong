// Runs inside the widget sandbox only. The authored handlers and all buttons
// stay where the model put them. Read state; never synthesize a button press.
function watchWidgetTabs(root) {
  const groups = new Set()
  let scheduled = 0
  // Some replies identify a tab group with a shared "-tab" class and
  // invert the foreground and fill on exactly one button. Keep the fill,
  // rather than substituting the underline used for a plain segment.
  function filledTab(row,buttons) {
    const first = buttons[0]
    const panel = row.nextElementSibling
    if (buttons.length<3 || !first || !Array.from(first.classList).some(c=>/(^|-)tab$/i.test(c)) ||
        !panel?.matches('div,p,section') || panel.children.length || panel.closest('[data-zz-motion="off"]') ||
        buttons.some(b=>b.className!==first.className || b.matches('[role],[aria-selected],[aria-pressed]') ||
          !b.style.backgroundColor || !b.style.color || b.style.backgroundImage!=='none')) return -1
    // Read authored styles so a color transition in flight cannot
    // temporarily become a third selection.
    const fills = buttons.map(b=>b.style.backgroundColor)
    if (new Set(fills).size!==2) return -1
    const index = fills.findIndex(fill=>fills.indexOf(fill)===fills.lastIndexOf(fill))
    if (index<0) return -1
    const on = buttons[index].style
    const off = buttons[(index+1)%buttons.length].style
    return on.color===off.backgroundColor && on.backgroundColor===off.color ? index : -1
  }
  function activeTab(row, buttons, filled) {
    if (buttons.length < 2 || buttons.length > 5 || row.closest('form,.zz-views,[data-zz-motion="off"]') ||
        buttons.some(b => b.tagName !== 'BUTTON' || b.childElementCount || b.disabled ||
          b.matches('[data-zz-send],[data-zz-submit],[type="submit"],[onclick*="zzSend"]') ||
          !b.textContent.trim() || b.textContent.trim().length > 8)) return -1
    const declared = row.matches('.zz-segment,[role="tablist"]')
    const style = getComputedStyle(row)
    if (style.flexDirection !== 'row' || row.matches('[aria-orientation="vertical"]') ||
        row.clientWidth < buttons.length * 56) return -1
    const first = buttons[0]
    if (filled>=0) return filled
    if (buttons.some(b => !b.offsetWidth || (!declared && (Math.abs(b.offsetTop-first.offsetTop)>1 ||
        Math.abs(b.offsetWidth-first.offsetWidth)>2)))) return -1
    // Declared single-selection strips. Leave independent toggles alone.
    if (declared) {
      const on = buttons.filter(b => b.matches('[aria-pressed="true"],[aria-selected="true"],[data-on]:not([data-on="false"])'))
      return on.length === 1 ? buttons.indexOf(on[0]) : -1
    }
    // Older replies used the same short, equal-width controls, changing only
    // the inline fill of one. Never infer a selection in an arbitrary grid.
    if (buttons.length < 3 || row.style.display !== 'flex' || style.display !== 'flex' || first.style.flexGrow !== '1' ||
        !first.style.color || !first.style.border || buttons.some(b =>
          b.matches('[class],[role],[aria-pressed],[aria-selected]') || b.style.flex !== first.style.flex ||
          b.style.border !== first.style.border || b.style.color !== first.style.color ||
          !b.style.backgroundColor || (b.style.backgroundImage && b.style.backgroundImage !== 'none'))) return -1
    const fills = buttons.map(b => b.style.backgroundColor)
    if (new Set(fills).size !== 2) return -1
    return fills.findIndex(fill => fills.indexOf(fill) === fills.lastIndexOf(fill))
  }
  function update(row) {
    const buttons = Array.from(row.children)
    const filled = row.matches('.zz-segment,[role="tablist"]') ? -1 : filledTab(row,buttons)
    const index = activeTab(row,buttons,filled)
    if (index < 0 && !row.matches('[data-zz-switch],[data-zz-choice]')) return
    const choice = index>=0 && filled>=0
    row.toggleAttribute('data-zz-choice',choice)
    const previous = buttons.findIndex(b=>b.hasAttribute('data-zz-current'))
    for (const [i,b] of buttons.entries()) {
      if (b.hasAttribute('data-zz-announced') && (!choice || i!==index)) {
        if (b.getAttribute('aria-current')==='true') b.removeAttribute('aria-current')
        b.removeAttribute('data-zz-announced')
      }
    }
    if (choice && !buttons.some(b=>b.hasAttribute('aria-current'))) {
      buttons[index].setAttribute('aria-current','true')
      buttons[index].setAttribute('data-zz-announced','')
    }
    row.toggleAttribute('data-zz-switch',index >= 0 && !choice)
    buttons.forEach((b,i) => b.toggleAttribute('data-zz-current',i === index))
    if (index < 0 || choice) {
      row.style.removeProperty('--zz-cursor')
      row.removeAttribute('data-zz-slide')
    }
    else {
      // Move the ink, not a layout property. CSS can redirect an in-flight
      // transition immediately, including when the reader reverses direction.
      const direction = getComputedStyle(row).direction === 'rtl' ? -1 : 1
      const cursor = (direction * row.clientWidth * ((index + .5) / buttons.length - .5)).toFixed(2) + 'px'
      if (row.style.getPropertyValue('--zz-cursor') !== cursor) {
        // A resize or expanding the same widget isn't a change of selection.
        row.toggleAttribute('data-zz-slide',previous >= 0 && previous !== index)
        row.style.setProperty('--zz-cursor',cursor)
      }
    }
  }
  function refresh() {
    if (scheduled) return
    scheduled = requestAnimationFrame(() => {
      scheduled = 0
      for (const row of groups) if (root.contains(row) && row.clientWidth) update(row)
    })
  }
  // Some authored handlers replace the buttons on each change. Observe
  // the strip, not the entire widget (which can include animated graphics).
  const watch = new MutationObserver(records=>{
    if (records.some(r=>r.type==='childList' || groups.has(r.target.parentElement))) refresh()
  })
  const sizes = window.ResizeObserver && new ResizeObserver(refresh)
  function discover() {
    watch.disconnect()
    sizes?.disconnect()
    groups.clear()
    for (const b of root.querySelectorAll('button:first-child')) {
      const row = b.parentElement
      if (row.children.length < 2 || row.children.length > 5 || row.querySelector(':scope > :not(button)')) continue
      if (!row.matches('.zz-segment,[role="tablist"]') && row.style.display!=='flex') continue
      groups.add(row)
      sizes?.observe(row)
      watch.observe(row,{childList:true, subtree:true,attributeFilter:['style','aria-pressed','aria-selected','data-on','disabled']})
    }
    if (groups.size) refresh()
  }
  if (!sizes) window.addEventListener('resize',refresh)
  return discover
}
