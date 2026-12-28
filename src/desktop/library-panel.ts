import {send,type Host,type Status} from './bridge.ts'
import {builtins,models,motionList,trackSummary,lookup,type Option} from './library.ts'
import {defaultProfile,sameProfile} from '../scene/render-profile.ts'
import {rates,refreshRate} from './cadence.ts'
import {selectedDisplay} from './layout.ts'

const el=(id:string)=>document.getElementById(id)!
const folders=document.querySelectorAll<HTMLButtonElement>('[data-folder],[data-import]')
for(const b of folders) b.onclick=()=>send({
  type:b.dataset.import?'importFolder':'openFolder',kind:b.dataset.import??b.dataset.folder
})

export function populate(id:string,opts:Option[],value:string) {
  const field=el(id) as HTMLSelectElement
  if(field.length!==opts.length || opts.some(([v,text],i)=>field.options[i].text!==text || field.options[i].value!==v))
    field.replaceChildren(...opts.map(([v,text])=>new Option(text,v)))
  if(field.value!==value) field.value=value
  return field
}

export function showLibrary(host:Host,info:Status) {
  const p=info.prefs,actor=p.scene===3
  for(const b of folders) {
    b.hidden=!host.catalog
    b.disabled=info.busy && !!b.dataset.import
  }
  el('save').hidden=!host.catalog
  const opts:Option[]=models(host)
  if(actor && info.name && !opts.some(([id])=>p.model===id)) opts.push([p.model,info.name+' · 已移除'])
  opts.push(['0','星环漫游'],['1','量子轨道'],['2','深度网格'])
  populate('scene',opts,actor?p.model:String(p.scene)).disabled=info.busy
  for(const key of ['motion','scene','preset']) el('row-'+key).hidden=!actor && !host.catalog
  const list=motionList(host,info)
  const active=p.performanceId && p.motion===info.choices.length-1 && p.motion>=0?p.performanceId:
    p.motion<0 || !info.choices.length?'still':String(p.motion)
  const performance=populate('performance',list,active)
  performance.disabled=!actor || info.busy || list.length<=1
  const linked=lookup(host,'motion',active)
  const details=linked?trackSummary(linked,info.format):''
  el('track-info').hidden=!details
  el('track-info').textContent=details?'已识别'+details+'。':''
  const scenes=builtins.slice()
  const looks:Option[]=[['default','模型默认']]
  const custom=!p.presetId && !sameProfile(p.profile,defaultProfile(info.cel))
  if(custom) looks.push(['custom','当前参数'])
  for(const item of host.catalog??[]) {
    if(item.kind==='scene') scenes.push([item.id,item.name])
    if(item.kind==='preset') looks.push([item.id,item.name])
  }
  populate('environment',scenes,p.environmentId??p.background).disabled=!actor || info.busy
  populate('preset',looks,p.presetId??(custom?'custom':'default')).disabled=!actor || info.busy

  const screens=p.layout==='single'?[selectedDisplay(host.displays,p.target)]:host.displays
  const hz=refreshRate(screens)
  const limits:Option[]=[['system','跟随系统 · '+hz+' Hz']]
  for(const n of rates) {
    if(n==='system' || (n>hz+.5 && n!==p.fps)) continue
    // Keep a saved faster setting when a slower display is plugged in.
    limits.push([String(n),n+' FPS'+(n>hz+.5?'（生效 '+hz+'）':'')])
  }
  populate('fps',limits,String(p.fps))
  const displays=screens.length===1?'当前屏幕为 '+hz+' Hz。':
    screens.every(d=>d.hz===hz)?'参与同步的屏幕均为 '+hz+' Hz。':'多屏按最低刷新率 '+hz+' Hz 同步。'
  const target=p.fps==='system'?'跟随系统，最高 '+hz+' FPS。':
    p.fps>hz+.5?'已选 '+p.fps+' FPS，当前最高 '+hz+' FPS。':
    '已选 '+p.fps+' FPS。'+(p.fps<hz-.5?'选「跟随系统」可将上限提高到 '+hz+' FPS。':'')
  el('refresh-info').textContent=displays+target+'顶部显示实际帧率。'
}
