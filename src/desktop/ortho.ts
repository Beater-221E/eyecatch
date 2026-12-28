import type {Vec3} from '../core/types.ts'
import {placedScreens,type Display,type ScreenTuning} from './layout.ts'

type View='front'|'top'|'side'
type Point={x:number,y:number}
type Frame={width:number,height:number,k:number,origin:Point}
type Drag={
  id:string,pointer:number,start:Point,frame:Frame,inverse:DOMMatrix,
  initial:ScreenTuning[string],badgeOffset?:Point,rotation?:{pivot:Point,bias:number,last:number,delta:number}
}
const blue='#365fdf',grey='#7891b4',rad=Math.PI/180
const limit=(v:number,bound:number)=>Math.min(bound,Math.max(-bound,v))
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
const bearing=(p:Point,q:Point)=>Math.atan2(q.y-p.y,q.x-p.x)
const polar=(p:Point,angle:number,r:number)=>({x:p.x+r*Math.cos(angle),y:p.y+r*Math.sin(angle)})
const midpoint=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})

function node(parent:SVGElement,tag:string,attrs:Record<string,string|number>,text?:string) {
  const item=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [key,value] of Object.entries(attrs)) item.setAttribute(key,String(value))
  if(text!==undefined) item.textContent=text
  parent.append(item)
  return item
}

function fit(svg:SVGSVGElement,points:Point[]):Frame {
  const width=svg.clientWidth||320,height=svg.clientHeight||190
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y)
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys)
  // A flat array can have zero projected width or height in an edge view.
  const k=Math.min(Math.max(1,width-42)/Math.max(1,right-left),Math.max(1,height-56)/Math.max(1,bottom-top))
  return {width,height,k,origin:{x:(width-k*(left+right))/2,y:(height-16-k*(top+bottom))/2}}
}

// Keep the number badges independently selectable even when several monitors
// coincide in a side view. Prefer the centre for a face and a leader for a line.
function badge(centre:Point,thin:boolean,normal:number,frame:Frame,occupied:Point[]) {
  for(const r of [0,22,35,51,70,95]) {
    if(!r && thin) continue
    for(const a of [0,180,45,-45,135,-135,90,-90]) {
      const p=polar(centre,normal+a*rad,r)
      if(p.x>=13 && p.x<=frame.width-13 && p.y>=13 && p.y<=frame.height-30 &&
        occupied.every(q=>distance(p,q)>=24)) return p
      if(!r) break
    }
  }
  return centre
}

/** Three orthographic projections from the same calibrated corners, in mm.
 * Screen-space Y goes down. Viewed from the right, +Z points left. */
export function ortho(svg:SVGSVGElement,kind:View,select:(id:string)=>void,edit:(patch:ScreenTuning[string])=>void) {
  const project=([x,y,z]:Vec3):Point=>kind==='front'?{x,y:-y}:kind==='top'?{x,y:z}:{x:-z,y:-y}
  const axis=kind==='front'?'roll':kind==='top'?'yaw':'pitch'
  const angleLabel=kind==='front'?'旋转':kind==='top'?'偏航':'俯仰'
  const sign=kind==='side'?-1:1
  let screens:Display[]=[],tuning:ScreenTuning={},selected='',primary=''
  let frame:Frame,drag:Drag|undefined,arm:{pivot:Point,bias:number}|undefined
  const badgeOffsets=new Map<string,Point>()
  const oldTouch=svg.style.touchAction,oldSelect=svg.style.userSelect
  svg.style.touchAction='none'
  svg.style.userSelect='none'

  function render() {
    svg.replaceChildren()
    badgeOffsets.clear()
    arm=undefined
    if(!screens.length) return
    const planes=placedScreens(screens,tuning).map(({id,corners,pivot},i)=>({
      id,number:i+1,points:[corners[0],corners[1],corners[3],corners[2]].map(project),pivot:project(pivot)
    }))
    frame=drag?.frame??fit(svg,planes.flatMap(p=>[...p.points,p.pivot]))
    const {width,height,k,origin}=frame
    svg.setAttribute('viewBox','0 0 '+width+' '+height)
    const px=(p:Point)=>({x:origin.x+p.x*k,y:origin.y+p.y*k})
    const active=planes.find(s=>s.id===selected)
    const occupied:Point[]=[]
    const angle=tuning[selected]?.[axis]??0
    const faces=node(svg,'g',{'stroke-linejoin':'round','stroke-linecap':'round'})
    const leaders=node(svg,'g',{'pointer-events':'none','stroke-width':1})
    const labels=node(svg,'g',{'font-size':11,'font-weight':600,'text-anchor':'middle'})
    const radius=Math.min(60,Math.max(38,height*.27))
    let knob:Point|undefined
    if(active && selected!==primary) {
      const pivot=px(active.pivot)
      // Pick an unobstructed side of the pivot. Keep that same reference ray
      // throughout a turn, including when the pointer crosses the ±180° seam.
      const preferred=kind==='side'?0:-Math.PI/2
      const fits=(bias:number)=>{
        const q=polar(pivot,bias+sign*angle*rad,radius)
        return q.x>16 && q.x<width-16 && q.y>16 && q.y<height-33
      }
      const bias=drag?.rotation?.bias??[0,1,-1,2].map(i=>preferred+i*Math.PI/2).find(fits)??preferred
      arm={pivot,bias}
      knob=polar(pivot,bias+sign*angle*rad,radius)
      occupied.push(pivot,midpoint(pivot,knob),knob)
    }
    // Reserve the grabbed badge first so it stays under the pointer even if
    // overlapping projections separate or the selection changes mid-drag.
    let grabbed:Point|undefined
    if(active && drag?.badgeOffset) {
      const centre=px(midpoint(active.points[0],active.points[2]))
      grabbed={x:centre.x+drag.badgeOffset.x,y:centre.y+drag.badgeOffset.y}
      occupied.push(grabbed)
    }
    // Draw the selected outline last. Number tags remain above all outlines.
    planes.sort((a,b)=>Number(a.id===selected)-Number(b.id===selected))
    for(const {id,points,number} of planes) {
      const [a,b,c,d]=points.map(px)
      const centre=midpoint(a,c),on=id===selected,colour=on?blue:grey
      const [p,q]=distance(a,c)>=distance(b,d)?[a,c]:[b,d]
      const span=distance(p,q),area=Math.abs((b.x-a.x)*(d.y-a.y)-(b.y-a.y)*(d.x-a.x))
      const thin=area<20*span
      const shape=node(faces,'g',{'data-panel':id,cursor:id===primary?'pointer':'move'})
      const name='屏幕 '+number+(id===primary?' · 主屏固定':' · 拖动移位')
      node(shape,'title',{},name)
      const path=[a,b,c,d].map(pt=>pt.x+','+pt.y).join(' ')
      node(shape,'polygon',{points:path,fill:on?'#b9ccff':'#dce6f5','fill-opacity':on ? .63 : .72,
        stroke:colour,'stroke-width':thin?(on?3:4):on?2:1.4})
      // A zero-area polygon must still have a generous pointer target.
      node(shape,'polygon',{points:path,fill:'transparent',stroke:'transparent',
        'stroke-width':thin?18:6,'pointer-events':'all'})
      const normal=thin?bearing(p,q)+Math.PI/2:Math.PI/2
      const pos=on && grabbed?grabbed:badge(centre,thin,normal,frame,occupied)
      badgeOffsets.set(id,{x:pos.x-centre.x,y:pos.y-centre.y})
      occupied.push(pos)
      const tag=node(labels,'g',{'data-screen':id,cursor:id===primary?'pointer':'move',
        'aria-label':name,role:'button',tabindex:0,transform:'translate('+pos.x+' '+pos.y+')'})
      node(tag,'title',{},name)
      if(thin || distance(pos,centre)>26) node(leaders,'line',{x1:centre.x,y1:centre.y,x2:pos.x,y2:pos.y,stroke:colour})
      node(tag,'circle',{r:12,fill:'transparent'})
      node(tag,'circle',{r:10,fill:on?blue:'#657d9f',stroke:'white','stroke-width':1.4})
      node(tag,'text',{y:3.8,fill:'white','pointer-events':'none'},String(number))
    }
    if(arm && knob) {
      const {pivot}=arm
      node(svg,'line',{x1:pivot.x,y1:pivot.y,x2:knob.x,y2:knob.y,stroke:blue,
        'stroke-width':1.3,'stroke-dasharray':'3 3','pointer-events':'none'})
      const centre=node(svg,'g',{'data-pivot':selected,transform:'translate('+pivot.x+' '+pivot.y+')','pointer-events':'none'})
      node(centre,'circle',{r:5,fill:'white',stroke:blue,'stroke-width':1.4})
      node(centre,'path',{d:'M-8 0H8M0 -8V8',stroke:blue,'stroke-width':1.2})
      const handle=node(svg,'g',{'data-rotate':axis,transform:'translate('+knob.x+' '+knob.y+')',
        cursor:'grab',role:'slider',tabindex:0,'aria-label':angleLabel,'aria-valuemin':-90,'aria-valuemax':90,'aria-valuenow':angle})
      node(handle,'title',{},'绕十字中心拖动调整'+angleLabel)
      node(handle,'circle',{r:12,fill:blue,'fill-opacity':.13})
      node(handle,'circle',{r:7.5,fill:blue,stroke:'white','stroke-width':2})
      node(handle,'circle',{r:2.2,fill:'white'})
    }
    const guide=node(svg,'g',{'font-size':11,'font-weight':500,fill:'#627894','pointer-events':'none'})
    node(guide,'text',{x:10,y:height-7},kind==='front'?'X →　Y ↑':kind==='top'?'X →　Z ↓':'Z ←　Y ↑')
    if(arm) node(guide,'text',{x:width-10,y:height-7,'text-anchor':'end',fill:blue},angleLabel+' '+angle+'°')
  }

  function down(e:PointerEvent) {
    if(drag || e.button!==0 || !e.isPrimary || !(e.target instanceof Element)) return
    const target=e.target.closest('[data-screen],[data-panel],[data-rotate]')
    const inverse=svg.getScreenCTM()?.inverse()
    if(!target || !inverse) return
    const id=target.getAttribute('data-screen')??target.getAttribute('data-panel')??selected
    e.preventDefault()
    if(id!==primary) {
      const start=new DOMPoint(e.clientX,e.clientY).matrixTransform(inverse)
      const rotation=arm && target.hasAttribute('data-rotate')?
        {...arm,last:bearing(arm.pivot,start),delta:0}:undefined
      const badgeOffset=target.hasAttribute('data-screen')?badgeOffsets.get(id):undefined
      drag={id,pointer:e.pointerId,start,frame,inverse,initial:{...tuning[id]},rotation,badgeOffset}
      svg.setPointerCapture(e.pointerId)
    }
    if(id!==selected) select(id)
  }

  function move(e:PointerEvent) {
    if(!drag || e.pointerId!==drag.pointer || selected!==drag.id || selected===primary) return
    const {initial,start,rotation,inverse,frame}=drag
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(inverse)
    if(rotation) {
      if(distance(rotation.pivot,p)<6) return
      const a=bearing(rotation.pivot,p),delta=a-rotation.last
      rotation.last=a
      rotation.delta+=Math.atan2(Math.sin(delta),Math.cos(delta))
      const degrees=(initial[axis]??0)+sign*rotation.delta/rad
      edit({[axis]:limit(Math.round(degrees*10)/10,90)})
    } else {
      const dx=(p.x-start.x)/frame.k,dy=(p.y-start.y)/frame.k
      const xMm=limit(Math.round((initial.xMm??0)+dx),2000)
      const offsetMm=limit(Math.round((initial.offsetMm??0)+dy),500)
      const zMm=limit(Math.round((initial.zMm??0)+(kind==='top'?dy:-dx)),2000)
      edit(kind==='front'?{xMm,offsetMm}:kind==='top'?{xMm,zMm}:{zMm,offsetMm})
    }
  }

  function end(e:PointerEvent) {
    if(e.pointerId!==drag?.pointer) return
    drag=undefined
    render()
  }
  function key(e:KeyboardEvent) {
    if(!(e.target instanceof Element)) return
    const id=e.target.getAttribute('data-screen')
    if(id && (e.key==='Enter' || e.key===' ')) {
      e.preventDefault()
      select(id)
    } else if(e.target.hasAttribute('data-rotate') && selected!==primary) {
      const delta=e.key==='ArrowRight'||e.key==='ArrowUp'?1:e.key==='ArrowLeft'||e.key==='ArrowDown'?-1:0
      if(!delta) return
      e.preventDefault()
      edit({[axis]:limit((tuning[selected]?.[axis]??0)+delta,90)})
      svg.querySelector<SVGElement>('[data-rotate]')?.focus()
    }
  }
  const events=new AbortController()
  const opt={signal:events.signal}
  svg.addEventListener('pointerdown',down,opt)
  svg.addEventListener('pointermove',move,opt)
  svg.addEventListener('pointercancel',end,opt)
  svg.addEventListener('lostpointercapture',end,opt)
  svg.addEventListener('pointerup',end,opt)
  svg.addEventListener('keydown',key,opt)
  const observer=new ResizeObserver(render)
  observer.observe(svg)
  return {
    update(next:Display[],settings:ScreenTuning,selectedId:string) {
      screens=next
      tuning=settings
      primary=(screens.find(s=>s.primary)??screens[0])?.id??''
      selected=screens.some(s=>s.id===selectedId)?selectedId:primary
      if(drag && (drag.id!==selected || selected===primary)) drag=undefined
      render()
    },
    dispose() {
      observer.disconnect()
      events.abort()
      if(drag && svg.hasPointerCapture(drag.pointer)) svg.releasePointerCapture(drag.pointer)
      drag=undefined
      svg.style.touchAction=oldTouch
      svg.style.userSelect=oldSelect
      svg.replaceChildren()
    }
  }
}
