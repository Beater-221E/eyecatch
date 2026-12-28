import type { createConcert } from '../scene/concert.ts'
import { clockText, type Transport } from '../scene/playback.ts'
import { button, el, icon, input } from './dom.ts'

export function playerTools(stage:ReturnType<typeof createConcert>, clock:Transport) {
  const slider=input('seek'), rate=el<HTMLSelectElement>('rate')
  const loop=button('loop'), play=button('play-motion')
  const current=el('current-time'), end=el('end-time'), status=el('play-status')
  const panel=el('motion-module')
  let last='', lastTick=-1
  slider.oninput=()=>{clock.seek(slider.valueAsNumber);tick(true)}
  rate.onchange=()=>{stage.rate=parseFloat(rate.value)}
  loop.onclick=()=>{stage.repeat=!stage.repeat;tick(true)}
  play.onclick=()=>clock.toggle()
  button('restart').onclick=()=>{clock.seek(0);tick(true)}
  function tick(force=false) {
    const duration=stage.duration
    if(!duration || !force && (panel.hidden || el('concert-panel').hidden)) return
    const time=Math.min(duration,clock.time())
    if(!force && lastTick===Math.floor(time/40)) return
    lastTick=Math.floor(time/40)
    slider.max=String(duration)
    slider.value=String(time)
    slider.style.setProperty('--pct',(time/duration*100)+'%')
    current.textContent=clockText(time)
    end.textContent=clockText(duration)
    const label=time>=duration ? '已结束' : clock.paused() ? '已暂停' : '播放中'
    if(last!==label) {
      status.textContent=last=label
      play.replaceChildren(icon(clock.paused() ? 'play':'pause'))
      play.setAttribute('aria-label',!clock.paused() ? '暂停动作' : time>=duration?'重新播放':'播放动作')
    }
    loop.setAttribute('aria-pressed',String(stage.repeat))
    loop.querySelector('span')!.textContent=stage.repeat?'循环':'单次'
    rate.value=stage.rate+'×'
  }
  return { tick,refresh(enabled:boolean) {
    el('timeline').hidden=!stage.duration
    loop.disabled=slider.disabled=rate.disabled=play.disabled=button('restart').disabled=!enabled
    tick(true)
  }}
}
