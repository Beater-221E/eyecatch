import { controls, defaultProfile, keys, parseProfile } from '../scene/render-profile.ts'
import type { createConcert } from '../scene/concert.ts'
import { button, el, input, toast } from './dom.ts'

export function renderSettings(stage: ReturnType<typeof createConcert>, change:()=>void) {
  const look=el<HTMLSelectElement>('artist-look')
  const sliders=keys.map(key=>{
    const row=document.createElement('label')
    row.className='range'
    row.innerHTML='<span>'+controls[key]+'<output for="tone-'+key+'"></output></span>'+
      '<input type="range" min="0" max="100" id="tone-'+key+'">'
    el('render-sliders').append(row)
    const slider=input('tone-'+key), output=row.querySelector('output')!
    function sync(){
      slider.value=String(stage.profile[key])
      slider.style.setProperty('--pct',slider.value+'%')
      output.textContent=slider.value
    }
    slider.oninput=()=>{ stage.profile[key]=slider.valueAsNumber;sync() }
    return {key,row,slider,sync}
  })
  const file=input('profile-file')
  function update() {
    const url=new URL(location.href)
    url.searchParams.set('look',stage.profile.style)
    history.replaceState(null,'',url)
    change()
  }
  look.onchange=()=>{
    stage.profile.style=look.value==='cel'?'cel':'pbr'
    update()
  }
  button('reset-profile').onclick=()=>{stage.profile=defaultProfile(!!stage.player?.cel);update()}
  button('save-profile').onclick=()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(stage.profile,null,2)],{type:'application/json'}))
    a.download='eyecatch-look.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1500)
  }
  button('load-profile').onclick=()=>file.click()
  file.onchange=async ()=>{
    const chosen=file.files?.[0]
    file.value=''
    if(!chosen) return
    try {
      if(chosen.size>65536) throw Error('渲染方案文件不能超过 64 KB')
      const next=parseProfile(await chosen.text())
      if(button('load-profile').disabled) return
      stage.profile=next
      update()
      toast(stage.cel && !stage.player?.cel ? '已应用灯光，当前模型保留原材质' : '已应用渲染方案')
    } catch(error) {toast(error)}
  }
  return (enabled:boolean)=>{
    const supportsCel=!!stage.player?.cel
    el('look-row').hidden=!supportsCel
    look.value=stage.profile.style
    look.disabled=button('load-profile').disabled=button('reset-profile').disabled=!enabled
    for(const {key,row,slider,sync} of sliders) {
      row.hidden=!['exposure','warmth','rim'].includes(key) && !(supportsCel && stage.cel)
      slider.disabled=!enabled
      sync()
    }
  }
}
