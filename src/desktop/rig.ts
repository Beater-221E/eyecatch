import type {Preferences} from './bridge.ts'
import {placedScreens,type Display,type ScreenTuning} from './layout.ts'
import {defaultViewer,invalidPlane,viewerPoint,type Viewer} from './viewer.ts'
import {ortho} from './ortho.ts'
import './rig.css'

type Draft=Pick<Preferences,'viewer'|'tuning'|'gain'>
type Pose=ScreenTuning[string]
const el=(id:string)=>document.getElementById(id)!
const button=(id:string)=>el(id) as HTMLButtonElement

export function createRig(send:(value:unknown)=>void,fit:()=>void) {
  const dialog=el('rig') as HTMLDialogElement
  const picker=el('rig-screen') as HTMLSelectElement
  const fields=new Map<string,HTMLInputElement>()
  let screens:Display[]=[],draft:Draft,selected='',originalGain=1,timer=0,grid=false
  const views=(['front','side','top'] as const).map(kind=>
    ortho(document.querySelector<SVGSVGElement>('#rig-'+kind)!,kind,select,edit))

  function select(id:string) {
    picker.value=selected=id
    update(false)
  }
  function edit(patch:Pose) {
    const pose={...draft.tuning[selected],...patch}
    for(const key of Object.keys(pose) as (keyof Pose)[]) if(!pose[key]) delete pose[key]
    if(Object.keys(pose).length) draft.tuning[selected]=pose
    else delete draft.tuning[selected]
    update()
  }
  function field(group:string,key:string,title:string,min:number,max:number,step:number,fn:(n:number)=>void,angle=false) {
    const label=document.createElement('label'),number=document.createElement('input')
    number.id='rig-'+key
    Object.assign(number,{type:'number',min,max,step})
    number.setAttribute('aria-label',title)
    label.textContent=title
    if(angle) {
      const slider=document.createElement('input')
      Object.assign(slider,{type:'range',min,max,step})
      slider.id=number.id+'-range'
      slider.setAttribute('aria-label',title+'角度')
      slider.oninput=()=>fn(slider.valueAsNumber)
      label.append(slider)
    }
    label.append(number)
    number.oninput=()=>{
      if(number.value && number.validity.valid) fn(number.valueAsNumber)
      else validate()
    }
    number.onblur=()=>{if(!number.value || !number.validity.valid) update(false)}
    number.onkeydown=e=>{if(e.key==='Enter') number.blur()}
    fields.set(key,number)
    el(group).append(label)
  }
  for(const [key,title,max] of [['xMm','向右',2000],['offsetMm','向下',500],['zMm','向前',2000]] as const)
    field('rig-translation',key,title,-max,max,1,n=>edit({[key]:n}))
  for(const [key,title] of [['yaw','偏航'],['pitch','俯仰'],['roll','旋转']] as const)
    field('rig-angles',key,title,-90,90,.1,n=>edit({[key]:n}),true)
  for(const [key,title,min,max] of [['distanceMm','视距',250,2000],['xMm','偏右',-1500,1500],['yMm','偏上',-750,750]] as const)
    field('rig-seat','seat-'+key,title,min,max,1,n=>{draft.viewer[key]=n;update()})

  function validate() {
    const i=invalidPlane(placedScreens(screens,draft.tuning),viewerPoint(draft.viewer))
    const invalid=Array.from(fields.values()).find(f=>!f.value || !f.validity.valid)
    const message=invalid?'请填写 '+invalid.min+' 至 '+invalid.max+' 范围内的有效数值。':
      i>=0?'屏幕 '+(i+1)+' 背向眼位或离眼位过近，请调整角度、前后位置或观看距离。':''
    button('rig-save').disabled=!!message
    el('rig-warning').hidden=!message
    el('rig-warning').textContent=message
    el('rig-live').style.visibility=message?'hidden':''
    return !message
  }
  function update(preview=true) {
    const locked=!!screens.find(s=>s.id===selected)?.primary
    const pose=draft.tuning[selected]??{}
    for(const [key,number] of fields) {
      const seat=key.startsWith('seat-')
      const n=seat?draft.viewer[key.slice(5) as keyof Viewer]:pose[key as keyof Pose]??0
      if(document.activeElement!==number || !number.value || !number.validity.valid) number.value=String(n)
      number.disabled=!seat && locked
      const slider=document.getElementById(number.id+'-range') as HTMLInputElement|null
      if(slider) {slider.value=String(n);slider.disabled=locked}
    }
    button('rig-reset').disabled=locked
    el('rig-origin').hidden=!locked
    el('rig-strength').textContent='跟随强度 '+draft.gain+'×'
    button('rig-natural').textContent=draft.gain===1?'恢复 '+originalGain+'×':'真实比例 1×'
    button('rig-natural').hidden=originalGain===1
    for(const view of views) view.update(screens,draft.tuning,selected)
    if(!validate() || !preview) return
    fit()
    if(!timer) timer=window.setTimeout(()=>{
      timer=0
      if(validate()) send({mode:'preview',...draft,grid})
    },35)
  }
  function open(displays:Display[],prefs:Preferences) {
    if(dialog.open || displays.length<2) return
    screens=displays
    draft=structuredClone({tuning:prefs.tuning,viewer:prefs.viewer,gain:prefs.gain})
    originalGain=prefs.gain
    grid=false
    button('rig-grid').setAttribute('aria-pressed','false')
    picker.replaceChildren(...screens.map((s,i)=>new Option((i+1)+' · '+(s.primary?'主屏':s.w<s.h?'竖屏':'扩展屏')+'  '+s.w+' × '+s.h,s.id)))
    picker.value=selected=(screens.find(s=>s.id===prefs.target && !s.primary)??screens.find(s=>!s.primary)!).id
    el('rig-live').append(el('screens'))
    dialog.showModal()
    update()
    picker.focus({preventScroll:true})
  }
  function close(save=false) {
    if(!dialog.open || (save && !validate())) return
    clearTimeout(timer)
    timer=0
    el('backdrop').prepend(el('screens'))
    dialog.close()
    send(save?{mode:'save',...draft}:{mode:'cancel'})
    fit()
  }
  picker.onchange=()=>select(picker.value)
  dialog.oncancel=e=>{e.preventDefault();close()}
  button('rig-reset').onclick=()=>{
    const diagonalMm=draft.tuning[selected]?.diagonalMm
    if(diagonalMm) draft.tuning[selected]={diagonalMm}
    else delete draft.tuning[selected]
    update()
  }
  button('rig-seat-reset').onclick=()=>{draft.viewer={...defaultViewer};update()}
  button('rig-grid').onclick=()=>{
    grid=!grid
    button('rig-grid').setAttribute('aria-pressed',String(grid))
    update()
  }
  button('rig-natural').onclick=()=>{draft.gain=draft.gain===1?originalGain:1;update()}
  button('rig-cancel').onclick=()=>close()
  button('rig-save').onclick=()=>close(true)
  return {open,close,get current(){return dialog.open?draft:undefined}}
}
