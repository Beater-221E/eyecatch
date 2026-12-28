import {createElement,ArrowDownToLine,GalleryHorizontalEnd,Monitor,PanelsTopLeft,Pause,Play,SkipBack,
  Repeat,RotateCcw,FolderOpen,Plus,Save,Power,Expand,Shrink,Wallpaper,Box} from 'lucide'
import {controls,keys} from '../scene/render-profile.ts'
import {clockText,speeds} from '../scene/playback.ts'
import {connect,send as nativeSend,fullBodySize,type Event,type Host,type Status,type Progress} from './bridge.ts'
import {extent,physicalLayout,placedScreens,positionKey,selectedDisplay} from './layout.ts'
import {previewPlane} from './preview-plane.ts'
import {defaultViewer,invalidPlane,viewerPoint} from './viewer.ts'
import {natural} from '../scene/secondary-motion.ts'
import {populate,showLibrary} from './library-panel.ts'
import {createRig} from './rig.ts'
import {setupHelp} from './help.ts'
import type {Vec3} from '../core/types.ts'
import {boundedPosition,centered,type Position} from '../scene/position.ts'

const icons={rig:Box,wallpaper:Wallpaper,pause:Pause,play:Play,rewind:SkipBack,repeat:Repeat,tray:ArrowDownToLine,span:GalleryHorizontalEnd,
  each:PanelsTopLeft,single:Monitor,reset:RotateCcw,open:FolderOpen,add:Plus,save:Save,power:Power,expand:Expand,shrink:Shrink}
function icon(name:keyof typeof icons) {
  const svg=createElement(icons[name])
  svg.setAttribute('aria-hidden','true')
  return svg
}
for(const i of document.querySelectorAll<HTMLElement>('[data-icon]')) i.replaceWith(icon(i.dataset.icon as keyof typeof icons))
const el=(id:string)=>document.getElementById(id)!
const button=(id:string)=>el(id) as HTMLButtonElement
const input=(id:string)=>el(id) as HTMLInputElement
const select=(id:string)=>el(id) as HTMLSelectElement
setupHelp()
let send=nativeSend
const change=(key:string,value:unknown)=>send({type:'change',key,value})
let host:Host|undefined,info:Status|undefined,progress:Progress|undefined,toastTimer=0
let signature='',lastLayout='',slider='',lastPlay=''
let wallEye:Vec3|undefined,sequence=0,displayed=0
let focused=false,focusId=''
const spareImages:HTMLImageElement[]=[]
function notify(error:unknown) {
  el('message').textContent=error instanceof Error?error.message:String(error)
  el('message').hidden=false
  clearTimeout(toastTimer)
  toastTimer=window.setTimeout(()=>el('message').hidden=true,3800)
}
function setPressed(target:Element,pressed:boolean) {target.setAttribute('aria-pressed',String(pressed))}
function chooseDisplay(id:string) {
  if(!info || (info.prefs.layout==='each' && info.prefs.scene!==3 && !host?.studio)) return
  if(focused && info.prefs.layout==='span' && host) {
    focusId=id
    drawLayout(host,info)
    return
  }
  if(info.prefs.layout==='span' && id===selected()) return
  change('target',id)
}
function selected() {return selectedDisplay(host!.displays,info!.prefs.target).id}
function previewId() {
  return focused && info?.prefs.layout==='span' && host?.displays.some(s=>s.id===focusId)?focusId:selected()
}
function position(id:string) {
  const {positions,layout}=info!.prefs
  return positions[positionKey(layout,id)]??centered
}
function move(id:string,point:Position) {change('position',{id,point})}
function home() {
  if(rig.current || !info || info.busy || info.prefs.scene!==3) return
  if(focused && info.prefs.layout==='span') focusPreview(false)
  change('home',true)
}
button('center-actor').onclick=home
el('screens').ondblclick=home
el('screens').onwheel=e=>{
  if(!info || info.busy || info.prefs.scene!==3 || rig.current || !e.deltaY || e.ctrlKey) return
  e.preventDefault()
  change('size',Math.min(360,Math.max(65,Math.round(info.prefs.size*100)-Math.sign(e.deltaY)*5))/100)
}
button('recenter').onclick=()=>change('recenter',true)
const buttons:HTMLButtonElement[]=[],chips:HTMLButtonElement[]=[]
const rig=createRig(value=>change('rig',value),fit)
let projection:ReturnType<typeof previewPlane>|undefined
button('open-rig').onclick=()=>{
  if(!info || !host || info.busy) return
  if(focused) focusPreview(false)
  rig.open(host.displays,info.prefs)
}
function focusPreview(value:boolean) {
  focused=value
  focusId=value && info && host?selected():''
  el('screens').classList.toggle('focused',focused)
  button('focus-preview').replaceChildren(icon(focused?'shrink':'expand'),focused?'返回总览':'放大预览')
  if(host && info) drawLayout(host,info)
}
button('focus-preview').onclick=()=>focusPreview(!focused)
window.addEventListener('keydown',e=>{if(e.key==='Escape' && focused) focusPreview(false)})
function enableDrag(b:HTMLElement,id?:string) {
  let drag:{pointer:number,x:number,y:number,anchor:Position,width:number,height:number,
    target:number,plane:typeof projection}|undefined
  let moved=false
  if(id!==undefined) b.onclick=e=>{
    // A tap on the part of the actor across the seam must not teleport it.
    // The device buttons are the explicit way to move to a different screen.
    if(info?.prefs.layout==='span' && info.prefs.scene===3) return
    if(!moved || e.detail===0) chooseDisplay(id)
  }
  b.onpointerdown=e=>{
    if(id===undefined && e.target!==b) return
    moved=false
    if(!e.isPrimary || e.button!==0 || !b.classList.contains('movable') || !info || info.busy || rig.current) return
    const plane=info.prefs.layout==='span'?projection:undefined
    // The grabbed part may be on the other side of the seam from the origin.
    const origin=plane?selected():id
    if(origin===undefined) return
    const i=host!.displays.findIndex(s=>s.id===origin),p=position(origin)
    const {width,height}=b.getBoundingClientRect(),flat=info.prefs.spanPoint
    const u=.5+p.x/100,v=.5-p.y/100
    const anchor=plane && flat?.id===origin?plane.pixel(flat):
      plane?.views[i].point(u,v)??{x:width*u,y:height*v}
    // Snapshot the projection so a resize or delayed status message cannot
    // shift the grab point. Pointer capture keeps the drag alive over gaps.
    drag={pointer:e.pointerId,x:e.clientX,y:e.clientY,anchor,width,height,target:i,plane}
    b.setPointerCapture(e.pointerId)
  }
  function update(e:PointerEvent,finish:boolean) {
    if(!drag || drag.pointer!==e.pointerId) return
    const point=drag
    if(finish) drag=undefined
    const dx=e.clientX-point.x,dy=e.clientY-point.y
    if(!moved && Math.hypot(dx,dy)<3) return
    moved=true
    const x=point.anchor.x+dx,y=point.anchor.y+dy,key=finish?'position':'drag'
    if(point.plane) {
      const next=point.plane.drag(x,y,point.target)
      point.target=next.index
      change(key,{id:host!.displays[next.index].id,point:next.point,flat:next.flat})
    } else change(key,{id,point:boundedPosition((x/point.width-.5)*100,(.5-y/point.height)*100)})
  }
  b.onpointermove=e=>update(e,false)
  b.onpointerup=e=>update(e,true)
  b.onlostpointercapture=e=>{
    if(!drag || drag.pointer!==e.pointerId) return
    if(moved) change('cancelDrag',true)
    drag=undefined
  }
  if(id!==undefined) b.onkeydown=e=>{
    if(!b.classList.contains('movable')) return
    const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft')
    const dy=Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown')
    if(!dx && !dy) return
    e.preventDefault()
    const active=info?.prefs.layout==='span'?selected():id,p=position(active)
    if(info?.prefs.layout==='span' && projection && host) {
      const i=host.displays.findIndex(s=>s.id===active),flat=info.prefs.spanPoint
      const at=flat?.id===active?projection.pixel(flat):projection.views[i].point(.5+p.x/100,.5-p.y/100)
      const step=e.shiftKey?8:1
      const next=projection.drag(at.x+dx*step,at.y-dy*step,i)
      change('position',{id:host.displays[next.index].id,point:next.point,flat:next.flat})
      return
    }
    move(active,boundedPosition(p.x+dx,p.y+dy))
  }
}
// A character released in a physical gap can be picked up in that same gap.
enableDrag(el('screens'))
function buildDisplays(state:Host) {
  const next=JSON.stringify(state.displays)
  if(next===signature) return
  displayed=++sequence
  wallEye=undefined
  signature=next
  if(rig.current) rig.close()
  const screens=el('screens'),devices=el('devices')
  screens.replaceChildren()
  devices.replaceChildren()
  buttons.length=chips.length=spareImages.length=0
  state.displays.forEach((s,i)=>{
    const b=document.createElement('button'),chip=document.createElement('button')
    b.className='monitor'
    const title=(i+1)+' · '+(s.primary?'主屏':s.h>s.w?'竖屏':'扩展屏')
    b.setAttribute('aria-label','选择显示器 '+(i+1))
    b.title=title+'  '+s.w+' × '+s.h
    const img=document.createElement('img'),badge=document.createElement('span')
    img.alt=''
    img.draggable=false
    badge.textContent=String(i+1)
    b.append(img,badge)
    chip.textContent=title
    const size=document.createElement('span')
    size.textContent=s.w+' × '+s.h
    chip.append(size)
    chip.title=b.title
    enableDrag(b,s.id)
    chip.onclick=()=>chooseDisplay(s.id)
    screens.append(b);devices.append(chip)
    buttons.push(b);chips.push(chip)
  })
  const guide=document.createElement('span')
  guide.id='guide-point'
  guide.hidden=true
  screens.append(guide)
  el('count').textContent=state.displays.length+' 块显示器'
  const second=state.displays.find(s=>!s.primary)??state.displays[0]
  populate('calibrate-screen',state.displays.map((s,i)=>[s.id,(i+1)+' · '+s.w+' × '+s.h]),second.id)
  fit()
}
function fit() {
  if(!host) return
  const draft=rig.current,span=!!draft || info?.prefs.layout==='span'
  const screens=host.displays
  el('screens').classList.toggle('span',span)
  const space=el(draft?'rig-live':'backdrop')
  const inset=draft?18:focused?12:host.studio?36:48
  const prefs=draft??info?.prefs
  projection=undefined
  const guide=el('guide-point')
  if(guide) guide.hidden=true
  if(span && prefs) {
    let panels=placedScreens(screens,prefs.tuning),eye=viewerPoint(prefs.viewer)
    // Match the renderer's fallback when a hot-plug invalidates calibration.
    if(invalidPlane(panels,eye)!==-1) {
      panels=placedScreens(screens)
      eye=viewerPoint(defaultViewer)
    }
    const focus=focused?screens.findIndex(s=>s.id===previewId()):undefined
    const live=wallEye && Math.abs(eye[2]-wallEye[2])<.01 && invalidPlane(panels,wallEye)===-1?wallEye:undefined
    projection=previewPlane(panels,eye,space.clientWidth-inset,space.clientHeight-inset,focus,live)
    Object.assign(el('screens').style,{width:projection.width+'px',height:projection.height+'px'})
    if(draft && guide && button('rig-grid').getAttribute('aria-pressed')==='true') {
      const marker=projection.pixel(projection.home(screens.findIndex(s=>s.primary)).flat)
      Object.assign(guide.style,{left:marker.x+'px',top:marker.y+'px'})
      guide.hidden=false
    }
    projection.views.forEach((view,i)=>Object.assign(buttons[i].style,view.style))
    return
  }
  const box=focused && info?selectedDisplay(screens,info.prefs.target):extent(screens)
  const scale=Math.min((space.clientWidth-inset)/box.w,(space.clientHeight-inset)/box.h)
  Object.assign(el('screens').style,{width:box.w*scale+'px',height:box.h*scale+'px'})
  buttons.forEach(b=>b.style.transform='')
  if(!focused) screens.forEach((s,i)=>{
    Object.assign(buttons[i].style,{left:(s.x-box.x)*scale+'px',top:(s.y-box.y)*scale+'px',
      width:s.w*scale+'px',height:s.h*scale+'px'})
  })
}
const resize=new ResizeObserver(fit)
resize.observe(el('backdrop'))
resize.observe(el('rig-live'))
function calibration() {
  if(!host || !info) return
  el('calibration').hidden=host.displays.length<2
  const id=select('calibrate-screen').value
  const auto=selectedDisplay(physicalLayout(host.displays),id)
  const saved=info.prefs.tuning[id]
  const diagonal=(Math.hypot(auto.w,auto.h)/25.4).toFixed(1)
  input('diagonal').placeholder=diagonal
  input('diagonal').value=saved?.diagonalMm?(saved.diagonalMm/25.4).toFixed(1):''
  el('dimensions').textContent=(auto.diagonalMm?'识别到 ':'估算 ')+diagonal+' 英寸'
  button('auto-size').disabled=!saved?.diagonalMm
}
select('calibrate-screen').onchange=calibration
input('hfov').onchange=()=>{
  const field=input('hfov')
  if(!field.checkValidity()) {
    notify('水平视场角应在 25° 到 140° 之间')
    field.value=String(info?.prefs.hfov??65)
    return
  }
  change('hfov',field.value?field.valueAsNumber:65)
}
input('diagonal').onchange=()=>{
  if(!info) return
  const field=input('diagonal')
  if(!field.checkValidity()) {notify('请输入 '+field.min+' 到 '+field.max+' 之间的有效数值');calibration();return}
  const id=select('calibrate-screen').value
  change('tuning',{id,...info.prefs.tuning[id],diagonalMm:field.value?field.valueAsNumber*25.4:undefined})
}
button('auto-size').onclick=()=>{
  const id=select('calibrate-screen').value
  change('tuning',{...info?.prefs.tuning[id],id,diagonalMm:undefined})
}
async function previews(images:Record<string,string>,eye?:Vec3) {
  if(!host?.opened) return
  const serial=++sequence
  // WebP decoding can complete in a different order for tall and wide views.
  // Commit all panels and their matching eye together, never half of a frame.
  const frames=host.displays.map(d=>{
    const img=spareImages.pop()??new Image()
    img.alt=''
    img.draggable=false
    if(images[d.id]) img.src=images[d.id]
    else img.removeAttribute('src')
    return img
  })
  try {await Promise.all(frames.filter(img=>img.src).map(img=>img.decode()))}
  catch {return}
  if(serial<=displayed) return
  displayed=serial
  frames.forEach((frame,i)=>{
    const old=buttons[i].firstElementChild!
    old.replaceWith(frame)
    if(old instanceof HTMLImageElement && spareImages.length<frames.length) spareImages.push(old)
  })
  if(eye || wallEye) {wallEye=eye;fit()}
}
function drawLayout(state:Host,current:Status) {
  const {layout,scene}=current.prefs
  if(layout!=='span') focusId=''
  const active=previewId(),actor=scene===3
  if(state.studio) studio?.focus(focused?active:'')
  el('screens').classList.toggle('movable',actor && layout==='span')
  state.displays.forEach((s,i)=>{
    const selected=s.id===active || (layout==='each' && !actor && !state.studio)
    buttons[i].hidden=focused && !selected
    for(const control of [buttons[i],chips[i]]) setPressed(control,selected)
    buttons[i].classList.toggle('movable',actor && (layout!=='single' || selected))
  })
  button('center-actor').hidden=!actor
  button('open-rig').hidden=state.displays.length<2
  button('open-rig').disabled=current.busy || !state.active
  button('focus-preview').disabled=current.busy || !state.active
  fit()
  calibration()
  el('layout').hidden=state.displays.length===1
  const hint=el('hint')
  const gesture=focused?'点击编号切换预览，按 Esc 返回总览。':
    actor ? state.displays.length===1?'拖动预览移动角色，也可用方向键微调。':
    layout==='each'?'拖动任一屏幕中的角色，位置按屏幕分别保存。':
    layout==='span'?'拖动角色跨屏，或点击下方设备按钮移动。双击归位，滚轮缩放。':
    '点击选择壁纸屏幕，拖动预览调整角色位置。'
    :state.displays.length===1?'接入更多显示器后会自动更新排列。':
    layout==='span'?'按主屏和校准眼位连续取景。选择屏幕可单独查看。':
    layout==='each'?'按各屏幕比例独立取景，两边共用同一视点与时间轴。':'点击要使用动态壁纸的屏幕，其他屏幕保留系统壁纸。'
  hint.textContent=gesture+(hint.dataset.preview??'')
}

const sliders=new Map<string,(n:number)=>void>()
function range(group:string,key:string,label:string,min:number,max:number,step:number,unit='',factor=1,
  update:(value:number)=>void=value=>change(key,value)) {
  const row=document.createElement('label'),out=document.createElement('output'),field=document.createElement('input')
  row.className='range'
  row.textContent=label
  field.id='adjust-'+key
  field.setAttribute('aria-label',label)
  Object.assign(field,{type:'range',min:String(min),max:String(max),step:String(step)})
  row.append(out,field)
  el(group).append(row)
  field.onpointerdown=()=>slider=key
  field.oninput=()=>{out.textContent=field.value+unit;update(field.valueAsNumber/factor)}
  sliders.set(key,n=>{
    if(slider===key) return
    const next=Math.round(n*factor/step)*step
    if(Math.abs(field.valueAsNumber-next)>1e-6) field.value=String(next)
    if(out.textContent!==field.value+unit) out.textContent=field.value+unit
  })
}
range('composition','size','大小',65,360,5,'%',100)
range('composition','turn','朝向',-180,180,1,'°')
range('composition','depth','舞台前后',-70,60,2,' mm')
range('gain-control','gain','跟随强度',.5,4,.1,'×')
for(const axis of ['x','y'] as const)
  range('position',axis,axis==='x'?'左右':'上下',-50,50,.1,'%',1,value=>{
    const id=selected()
    move(id,{...position(id),[axis]:value})
  })
range('smoothing','smoothing','跟随平滑度',0,100,1,'%')
range('smoothing','deadband','忽略微小偏移',0,2,.05,'°')
for(const key of keys) range('tones',key,controls[key],0,100,1)
window.addEventListener('pointerup',()=>slider='')
window.addEventListener('pointercancel',()=>slider='')
const tabs=[...document.querySelectorAll<HTMLButtonElement>('.inspector [role="tab"]')]
function activateTab(next:HTMLButtonElement) {
  if(next.getAttribute('aria-selected')==='true') return
  for(const tab of tabs) {
    const active=tab===next
    tab.setAttribute('aria-selected',String(active))
    tab.tabIndex=active?0:-1
    el(tab.getAttribute('aria-controls')!).hidden=!active
  }
  el('panels').scrollTop=0
}
tabs.forEach((tab,i)=>{
  tab.onclick=()=>activateTab(tab)
  tab.onkeydown=e=>{
    const index=e.key==='ArrowLeft'?(i+tabs.length-1)%tabs.length:e.key==='ArrowRight'?(i+1)%tabs.length:
      e.key==='Home'?0:e.key==='End'?tabs.length-1:-1
    if(index<0 || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    activateTab(tabs[index])
    tabs[index].focus()
  }
})
for(const id of ['pause','hide','restart','exit']) button(id).onclick=()=>send({type:id})
button('wallpaper').onclick=()=>{
  if(!host?.canWallpaper) return
  if(!host.studio && (!host.active || host.problem)) return nativeSend({type:'returnStudio'})
  button('wallpaper').disabled=true
  el('waiting').hidden=false
  el('waiting').textContent=host.studio?'正在应用动态壁纸…':'正在返回工作台…'
  change('output',true)
}
input('startup').onchange=()=>send({type:'startup',value:input('startup').checked})
input('smart').onchange=()=>change('smart',input('smart').checked)
for(const key of ['layout','view','shots']) for(const b of el(key).querySelectorAll('button'))
  b.onclick=()=>change(key==='shots'?'size':key,
    key==='shots' && b.dataset.value==='1' && info?fullBodySize(info.prefs.model,info.prefs.performanceId):b.dataset.value)
for(const key of ['physics','scene','performance','environment','preset','rate','quality','fps','style']) select(key).onchange=()=>change(key,select(key).value)
for(const n of speeds) select('rate').add(new Option(n+'×',String(n)))
button('play').onclick=()=>change('play',true)
button('rewind').onclick=()=>change('seek',0)
button('repeat').onclick=()=>change('repeat',!info?.prefs.repeat)
input('seek').onpointerdown=()=>slider='seek'
input('seek').oninput=()=>{
  el('now').textContent=clockText(input('seek').valueAsNumber)
  change('seek',input('seek').valueAsNumber)
}
button('save').onclick=()=>{
  if(info && host?.catalog) nativeSend({type:'savePreset',value:JSON.stringify(info.prefs.profile,null,2)})
}
function setPlay(playing:boolean) {
  const label=playing?'暂停动作':'播放动作'
  if(label===lastPlay) return
  lastPlay=label
  button('play').replaceChildren(icon(playing?'pause':'play'))
  button('play').setAttribute('aria-label',label)
}
function stats() {
  if(!host) return
  const ok=host.active && !host.problem && !host.paused && !host.blocked && !info?.busy
  const still=info?.prefs.view==='fixed' && info.prefs.scene===3 && (info.prefs.environmentId || info.prefs.background!=='stage') &&
    (!info.duration || !progress?.playing)
  const count=still?0:progress?.fps
  el('running').classList.toggle('ok',ok)
  el('running').textContent=host.problem?'连接异常':info?.busy?'载入中':!host.active?'准备中':host.paused?'已暂停':
    host.blocked?'自动暂停':count?'运行中 · '+count+' FPS':'运行中'
  if(progress) {
    el('camera').textContent=progress.camera || (host.paused||host.blocked?'已暂停摄像头':
      info?.prefs.scene===3?'围绕人物 · 跟随头部方位':'仅跟随头部中心方位')
    if(slider!=='seek') {
      input('seek').value=String(Math.round(progress.time))
      el('now').textContent=clockText(progress.time)
    }
    setPlay(progress.playing)
  }
}
const dynamics={swing:'摆动幅度',damping:'阻尼',gravity:'重力',wind:'风力',collision:'碰撞余量'}
const parameters=Object.keys(dynamics) as (keyof typeof dynamics)[]
let selectedBake=''
for(const k of parameters) range('physics-ranges',k,dynamics[k],0,100,1,'%',1,()=>{})
button('physics-defaults').onclick=()=>{
  select('solver').value='bullet'
  parameters.forEach(k=>sliders.get(k)!(natural[k]))
}
button('rebake').onclick=()=>change('rebake',{
  solver:el('solver-row').hidden?undefined:select('solver').value,
  ...Object.fromEntries(parameters.map(k=>[k,input('adjust-'+k).valueAsNumber]))
})
function physicsTools(current:Status) {
  const {physics:state,prefs:p}=current
  const empty=el('physics-empty')
  const available=p.scene===3 && p.motion>=0 && !!state && state.state!=='unsupported'
  empty.hidden=available
  el('physics-tools').hidden=!available
  if(!available) {
    selectedBake=''
    empty.textContent=current.busy?'正在准备场景…':p.scene!==3?'请先在「场景」中选择角色模型。':
      !current.format?'当前模型不支持物理解算。':p.motion<0?'在「场景」中选择动作后即可解算。':
      '当前模型与动作不支持物理解算。'
    return
  }
  const mode=p.physics??'auto'
  select('physics').value=mode
  select('physics').disabled=select('solver').disabled=button('rebake').disabled=current.busy
  el('solver-row').hidden=!state.bullet || !state.light
  el('physics-advanced').hidden=mode==='off'
  const key=[p.model,p.performanceId,p.motion,state.generated,state.bullet].join('/')
  if(selectedBake!==key) {
    parameters.forEach(k=>sliders.get(k)!((state.parameters??natural)[k]))
    select('solver').value=state.parameters?.solver??'bullet'
    selectedBake=key
  }
  const labels={checking:'检查本地缓存…',baking:'正在解算 · '+(state.progress??0)+'%',off:'使用原始动作',unsupported:'',
    cached:'已读取本地缓存',baked:'已解算并保存',memory:'仅本次可用，未能保存',error:state.message??'缓存不可用'}
  const detail=state.parameters?.solver==='bullet'?'Bullet':state.bullet?'轻量':mode==='eco'?'逐帧采样':mode==='quality'?'球面插值':'平滑插值'
  el('physics-note').textContent=labels[state.state]+(state.state==='cached'||state.state==='baked'?' · '+detail:'')
}
function refresh() {
  if(!host) return
  buildDisplays(host)
  const output=button('wallpaper')
  output.hidden=!host.canWallpaper
  if(host.canWallpaper) {
    output.disabled=host.studio?(!host.active || !!info?.busy):!!info?.busy && host.active && !host.problem
    output.classList.toggle('solid',!!host.studio)
    output.replaceChildren(icon(host.studio?'wallpaper':'reset'),host.studio?'应用为壁纸':'恢复桌面')
    if(!host.studio) document.querySelector('h1')!.textContent='动态壁纸'
  }
  button('pause').disabled=!host.active
  button('pause').title=host.paused?'继续整个场景':'暂停整个场景'
  button('pause').replaceChildren(icon(host.paused?'play':'pause'),host.paused?'继续':'暂停')
  input('startup').checked=host.startup
  el('waiting').hidden=host.active && !host.problem && !info?.busy
  el('waiting').textContent=host.problem || (info?.physics?.state==='baking'?'正在解算动作 · '+info.physics.progress+'%':info?.busy?'正在载入场景…':'正在准备预览…')
  stats()
  if(!info) return
  const p=info.prefs,actor=p.scene===3
  const key=JSON.stringify([signature,p.layout,p.target,p.scene,p.tuning,p.viewer,info.busy,host.active,host.studio])
  if(key!==lastLayout) {drawLayout(host,info);lastLayout=key}
  showLibrary(host,info)
  physicsTools(info)
  for(const [key,value] of [['layout',p.layout],['view',p.view],['shots',String(p.size)]])
    for(const b of el(key).querySelectorAll('button')) setPressed(b,
      key==='shots' && b.dataset.value==='1'?p.size===fullBodySize(p.model,p.performanceId):b.dataset.value===value)
  el('framing').hidden=!actor
  el('cameraInfo').hidden=p.view!=='camera'
  if(document.activeElement!==input('hfov')) input('hfov').value=String(p.hfov)
  el('gain-control').hidden=p.view==='fixed'
  el('appearance').hidden=!actor
  el('no-actor').hidden=actor
  el('style-row').hidden=!info.cel
  for(const key of ['size','turn','depth','gain','smoothing','deadband'] as const) sliders.get(key)!(p[key])
  const id=selected()
  el('position-tools').querySelector('summary')!.textContent='微调位置 · 屏幕 '+(host.displays.findIndex(s=>s.id===id)+1)
  for(const axis of ['x','y'] as const) sliders.get(axis)!(position(id)[axis])
  for(const key of keys) {
    sliders.get(key)!(p.profile[key])
    input('adjust-'+key).parentElement!.hidden=!['exposure','rim','warmth'].includes(key) && !(info.cel && p.profile.style==='cel')
  }
  select('style').value=p.profile.style
  select('quality').value=p.quality
  input('smart').checked=p.smart
  el('clips').hidden=!actor || !info.duration
  select('rate').value=String(p.rate)
  setPressed(button('repeat'),p.repeat)
  setPlay(info.playing)
  input('seek').max=String(info.duration)
  el('end').textContent=clockText(info.duration)
  el('action-format').textContent=!actor?'选择角色模型后可搭配动作。':
    info.format==='vmd'?'将 VMD 动作、表情、口型和眼神放在同一个动作文件夹内。':
    info.format==='vrma'?'支持 VRMA 和人形 BVH。配套 VRMA 表情放在同一个动作文件夹内。':
    info.choices.length?'可选择模型内嵌的动作，或选「静立」停止播放。':'当前模型为静态展示。'
}
function receive(event:Event) {
  if(event.type==='host') {
    if(host?.opened && !event.opened && !event.studio) {
      displayed=++sequence
      spareImages.length=0
      for(const image of el('screens').querySelectorAll('img')) image.removeAttribute('src')
    }
    host=event
    refresh()
  }
  if(event.type==='status') {
    if(info?.playing!==event.playing && progress) progress.playing=event.playing
    info=event;refresh()
  }
  if(event.type==='progress') {progress=event;stats()}
  if(event.type==='preview') void previews(event.images,event.eye)
  if(event.type==='notice') notify(event.message)
}
let studio:ReturnType<typeof import('./preview.ts').bindStudio>|undefined
let pendingHost:Host|undefined
function setupError(e:unknown) {el('waiting').textContent='启动预览失败。'+String(e)}
function nativeEvent(event:Event) {
  if(event.type!=='host' || !event.studio) {receive(event);return}
  if(studio) {studio.update(event);return}
  if(pendingHost) {pendingHost=event;return}
  pendingHost=event
  document.body.classList.add('studio')
  document.querySelector('h1')!.textContent='实时预览'
  el('hide').hidden=el('desktop-options').hidden=true
  el('focus-preview').hidden=false
  button('focus-preview').disabled=true
  import('./preview.ts').then(module=>{
    studio=module.bindStudio(pendingHost!,receive)
    send=studio.send
    pendingHost=undefined
  }).catch(setupError)
}
if(!connect(nativeEvent)) {
  if(import.meta.env.DEV && new URLSearchParams(location.search).get('preview')==='dual') {
    import('./preview.ts').then(module=>module.preview(receive)).then(port=>{send=port})
      .catch(setupError)
  } else el('waiting').textContent='请从 EyeCatch.exe 打开桌面控制面板。'
}
