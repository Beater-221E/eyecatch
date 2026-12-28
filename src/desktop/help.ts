import {CircleHelp,createElement} from 'lucide'

// Keep each explanation beside its control for assistive technology. The
// popover top layer also works in the calibration dialog and scrolled panels.
export function setupHelp() {
  let current:HTMLButtonElement|undefined,pinned=false,timer=0,focusFrame=0
  function dismiss() {
    clearTimeout(timer)
    cancelAnimationFrame(focusFrame)
    if(!current) return
    document.getElementById(current.getAttribute('aria-controls')!)!.hidePopover()
    current.setAttribute('aria-expanded','false')
    current=undefined
    pinned=false
  }
  for(const tip of document.querySelectorAll<HTMLElement>('[data-help]')) {
    const button=document.createElement('button')
    const field=tip.dataset.for && document.getElementById(tip.dataset.for)
    const icon=createElement(CircleHelp)
    icon.setAttribute('aria-hidden','true')
    button.append(icon)
    button.type='button'
    button.className='help'
    button.setAttribute('aria-label',tip.dataset.help+'说明')
    button.setAttribute('aria-expanded','false')
    button.setAttribute('aria-controls',tip.id)
    button.setAttribute('aria-describedby',tip.id)
    tip.popover='manual'
    tip.setAttribute('role','tooltip')
    tip.before(button)
    if(field) field.setAttribute('aria-describedby',tip.id)

    function show(pin=false) {
      clearTimeout(timer)
      if(current===button) {pinned||=pin;return}
      if(!tip.textContent || !button.getClientRects().length) return
      dismiss()
      current=button
      pinned=pin
      button.setAttribute('aria-expanded','true')
      tip.showPopover()
      const rect=button.getBoundingClientRect(),gap=8
      const left=rect.left+(rect.width-tip.offsetWidth)/2
      const above=rect.top-tip.offsetHeight-gap
      tip.style.left=Math.max(gap,Math.min(left,innerWidth-tip.offsetWidth-gap))+'px'
      tip.style.top=Math.max(gap,above>=gap?above:Math.min(rect.bottom+gap,innerHeight-tip.offsetHeight-gap))+'px'
    }
    const anchor=button.closest('.with-help')??button
    for(const node of [anchor,field]) {
      if(!node) continue
      node.addEventListener('mouseenter',()=>{
        if(pinned) return
        if(current===button) {clearTimeout(timer);return}
        dismiss()
        timer=window.setTimeout(()=>{if(node.matches(':hover')) show()},node===field?480:220)
      })
      node.addEventListener('mouseleave',()=>{
        clearTimeout(timer)
        if(current===button && !pinned) timer=window.setTimeout(dismiss,150)
      })
    }
    tip.onmouseenter=()=>clearTimeout(timer)
    tip.onmouseleave=()=>{if(!pinned && !anchor.matches(':hover')) dismiss()}
    button.onfocus=()=>{
      if(button.matches(':focus-visible'))
        focusFrame=requestAnimationFrame(()=>{if(document.activeElement===button) show()})
    }
    button.onblur=()=>{if(current===button) dismiss()}
    button.onclick=()=>current===button && pinned?dismiss():show(true)
  }
  document.addEventListener('pointerdown',e=>{
    if(!(e.target instanceof Element) || !e.target.closest('.help,[data-help]')) dismiss()
  },true)
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape') return
    if(current) {
      e.preventDefault()
      e.stopPropagation()
    }
    dismiss()
  },true)
  // Scrolling a field into view can dispatch scroll just after mouseenter.
  // Close visible popovers, but let the pending hover recheck its target.
  document.addEventListener('scroll',()=>{if(current) dismiss()},true)
  document.addEventListener('change',dismiss,true)
  document.addEventListener('close',dismiss,true)
  window.addEventListener('resize',dismiss)
  window.addEventListener('blur',dismiss)
}
