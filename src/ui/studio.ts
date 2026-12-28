import { button, el } from './dom.ts'

const modules = [
  ['show-concert','actor-module','角色'],
  ['show-motion','motion-module','动作'],
  ['show-scenery','scenery-module','布景'],
  ['show-render','render-module','渲染']
] as const

/** Move shared controls instead of creating a second set of scene/session handlers. */
export function studioTools(enter:()=>void) {
  const panel=el('concert-panel'), display=button('open-display')
  const stage=el('stage'), modes=el('modes'), stats=document.querySelector<HTMLElement>('.stats')!
  const nav=document.querySelector('nav')!, dock=document.createElement('div')
  dock.id='dock'
  dock.hidden=true
  dock.setAttribute('role','group')
  dock.setAttribute('aria-label','舞台工具')
  stage.append(dock)
  let active=false,index=-1
  const buttons=modules.map(([id])=>button(id))
  function settings(open:boolean) {
    document.body.classList.toggle('settings-open',open)
    display.setAttribute('aria-expanded',String(open))
  }
  function show(next=-1) {
    index=next
    panel.hidden=index===-1
    if(index>=0) {
      settings(false)
      el('module-name').textContent=modules[index][2]
      panel.scrollTop=0
    }
    modules.forEach(([,id],i)=>{
      el(id).hidden=i!==index
      buttons[i].setAttribute('aria-expanded',String(i===index))
    })
  }
  function close() {
    const previous=buttons[index]
    show()
    previous?.focus({preventScroll:true})
  }
  buttons.forEach((b,i)=>b.onclick=()=>{
    if(!active) enter()
    else show(index===i ? -1 : i)
  })
  display.onclick=()=>{
    show()
    settings(!document.body.classList.contains('settings-open'))
  }
  button('close-concert').onclick=close
  button('close-display').onclick=()=>{settings(false);display.focus()}
  document.addEventListener('pointerdown',e=>{
    const target=e.target
    if (!(target instanceof Node)) return
    if (!panel.hidden && !panel.contains(target) && !dock.contains(target) && !button('pause').contains(target)) show()
    if (!el('display-settings').contains(target) && !display.contains(target)) settings(false)
  })
  document.addEventListener('keydown',e=>{
    if (document.querySelector('dialog[open]')) return
    if (e.key==='Escape' && (!panel.hidden || document.body.classList.contains('settings-open'))) {
      e.preventDefault()
      if(!panel.hidden) close()
      else { settings(false); display.focus() }
    }
    if(e.key.toLowerCase()==='h') { show();settings(false) }
  })
  return {
    show,
    select(on:boolean) {
      if(on===active) return
      active=on
      settings(false)
      show()
      document.body.classList.toggle('studio',on)
      dock.hidden=!on
      el('actor-label').textContent=on?'角色':'角色舞台'
      buttons[0].setAttribute('aria-label',on?'角色':'角色舞台')
      if(on) {
        dock.append(...buttons)
        el('quick-modes').append(modes)
        el('advanced-tools').append(nav,stats)
      } else {
        button('pause').before(...buttons)
        el('mode-title').after(modes)
        display.after(nav)
        stage.after(stats)
      }
    }
  }
}
