import { Euler, Matrix4, Vector3 } from 'three'
import { flat, tiled } from '../core/topology-builders.ts'
import { rectCorners } from '../adapters/layout.ts'
import type { Quad, Surface, Vec3 } from '../core/types.ts'
import { centered, isPosition, type Position } from '../scene/position.ts'

export type Layout='span'|'each'|'single'
export type Display={id:string,x:number,y:number,w:number,h:number,primary:boolean,hz?:number,diagonalMm?:number,dpiScale?:number}
export type ScreenTuning=Record<string,{
  diagonalMm?:number,offsetMm?:number,xMm?:number,zMm?:number,yaw?:number,pitch?:number,roll?:number
}>
const limits={offsetMm:500,xMm:2000,zMm:2000,yaw:90,pitch:90,roll:90}
export type Positions=Record<string,Position>

export function selectedDisplay(screens:Display[],id:string) {
  return screens.find(s=>s.id===id)??screens.find(s=>s.primary)??screens[0]
}
export function savedPositions(value:unknown):Positions {
  if(!value || typeof value!=='object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([,p])=>isPosition(p)))
}

function validDiagonal(value:unknown):value is number {
  return typeof value==='number' && value>=4*25.4 && value<=120*25.4
}
export function savedTuning(value:unknown):ScreenTuning {
  if(!value || typeof value!=='object' || Array.isArray(value)) return {}
  const entries:[string,ScreenTuning[string]][]=[]
  for(const [id,item] of Object.entries(value)) {
    if(!item || typeof item!=='object' || Array.isArray(item)) continue
    const setting:ScreenTuning[string]={}
    if(validDiagonal(item.diagonalMm)) setting.diagonalMm=item.diagonalMm
    for(const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const n=item[key]
      if(typeof n==='number' && Math.abs(n)<=limits[key]) setting[key]=n
    }
    if(Object.keys(setting).length) entries.push([id,setting])
  }
  return Object.fromEntries(entries)
}

// In Windows coordinates the adjacent edges meet, but the pixel pitches can
// differ. Along their seam, preserve top/centre/bottom (or left/centre/right)
// alignment when one screen fits inside the other's span.
function relativeOrigin(a:Display,b:Display,mmA:Display,mmB:Display,axis:'x'|'y') {
  const size=axis==='x'?'w':'h'
  const delta=b[axis]-a[axis], travel=a[size]-b[size]
  if(delta===0) return mmA[axis]
  if(travel && delta/travel>=0 && delta/travel<=1)
    return mmA[axis]+delta/travel*(mmA[size]-mmB[size])
  return mmA[axis]+(delta>0?delta/a[size]*mmA[size]:delta/b[size]*mmB[size])
}

type Link={from:number,gap:number,overlap:number,axis:'x'|'y'}
function closer(a:Link,b:Link) {
  return a.gap<b.gap || (a.gap===b.gap && a.overlap>b.overlap)
}

function measure(screens:Display[],tuning:ScreenTuning) {
  const primary=Math.max(0,screens.findIndex(s=>s.primary))
  const settings=savedTuning(tuning)
  const pitches=screens.map(s=>{
    const diagonal=settings[s.id]?.diagonalMm??s.diagonalMm
    return validDiagonal(diagonal)?diagonal/Math.hypot(s.w,s.h):undefined
  })
  // UI scaling is only an estimate of relative PPI. Use a measured display
  // as the reference whenever possible, otherwise assume 96 DPI at 100%.
  const dpi=screens.map(s=>s.dpiScale && Number.isFinite(s.dpiScale) && s.dpiScale>0?s.dpiScale:undefined)
  const measured=pitches.findIndex(p=>p!==undefined)
  const ref=measured>=0 && pitches[primary]===undefined?measured:primary
  const refDpi=dpi[ref]
  const base=pitches[ref]??25.4/(96*(refDpi??1))
  const mm=screens.map((s,i)=>{
    const scale=dpi[i]
    const pitch=pitches[i]??(refDpi && scale?base*refDpi/scale:base)
    return {...s,x:s.x*pitch,y:s.y*pitch,w:s.w*pitch,h:s.h*pitch}
  })

  // Grow outwards from the primary. Prefer a shared edge over a corner,
  // so a chain of monitors keeps its seams even in reverse enumeration order.
  const placed=new Set([primary])
  const links:Link[]=screens.map(()=>({from:primary,gap:Infinity,overlap:0,axis:'x'}))
  let from=primary
  while(placed.size<screens.length) {
    const a=screens[from]
    let next=-1
    for(let i=0;i<screens.length;i++) {
      if(placed.has(i)) continue
      const b=screens[i]
      const dx=Math.max(a.x,b.x)-Math.min(a.x+a.w,b.x+b.w)
      const dy=Math.max(a.y,b.y)-Math.min(a.y+a.h,b.y+b.h)
      const link:Link={from,gap:Math.hypot(Math.max(dx,0),Math.max(dy,0)),overlap:Math.max(-dx,-dy),axis:dx>=dy?'x':'y'}
      if(closer(link,links[i])) links[i]=link
      if(next<0 || closer(links[i],links[next])) next=i
    }
    const parent=links[next].from
    for(const axis of ['x','y'] as const)
      mm[next][axis]=relativeOrigin(screens[parent],screens[next],mm[parent],mm[next],axis)
    placed.add(next)
    from=next
  }
  return {mm,primary,settings,links,placed}
}

/** Flat drag map in physical mm, with y measured down from the top. */
export function physicalLayout(screens:Display[],tuning:ScreenTuning={}):Display[] {
  if(!screens.length) return []
  const {mm,primary,settings}=measure(screens,tuning)
  for(const [i,s] of mm.entries()) if(i!==primary) s.y+=settings[s.id]?.offsetMm??0
  return mm
}

type PlacedScreen={id:string,corners:Quad,pivot:Vec3}

function foldScreens({mm,primary,settings,links,placed}:ReturnType<typeof measure>):PlacedScreen[] {
  const main=mm[primary],cx=main.x+main.w/2,cy=main.y+main.h/2
  const folds:Matrix4[]=[],result:PlacedScreen[]=[]
  const rad=Math.PI/180
  // Parents precede children in the insertion order of the spanning tree.
  for(const i of placed) {
    const s=mm[i],{from,axis}=links[i]
    const left=s.x-cx,right=s.x+s.w-cx,top=cy-s.y,bottom=cy-(s.y+s.h)
    const pose=i===primary?{}:settings[s.id]??{}
    const fold=new Matrix4()
    let px=0,py=0
    if(i!==primary) {
      // Hinge at the midpoint of the child's edge facing its neighbour.
      const parent=mm[from]
      px=axis==='x'?(s.x>=parent.x?left:right):(left+right)/2
      py=axis==='y'?(s.y>=parent.y?top:bottom):(top+bottom)/2
      // Intrinsic Y, X, Z: positive yaw brings the right edge forward,
      // positive pitch the top edge forward, positive roll turns clockwise.
      const angles=new Euler((pose.pitch??0)*rad,-(pose.yaw??0)*rad,-(pose.roll??0)*rad,'YXZ')
      fold.copy(folds[from])
        .multiply(new Matrix4().makeTranslation(px,py,0))
        .multiply(new Matrix4().makeRotationFromEuler(angles))
        .multiply(new Matrix4().makeTranslation(-px,-py,0))
    }
    folds[i]=fold
    // Absolute offsets are local to this display only. Children inherit
    // the rotation about the hinge, including the hinge's new position.
    const shift=new Vector3(pose.xMm??0,-(pose.offsetMm??0),pose.zMm??0)
    const at=(x:number,y:number):Vec3=>new Vector3(x,y,0).applyMatrix4(fold).add(shift).toArray()
    result[i]={id:s.id,pivot:at(px,py),corners:[at(left,bottom),at(right,bottom),at(left,top),at(right,top)]}
  }
  return result
}

/** Physical mm from the primary centre. +X right, +Y up, +Z towards the viewer. */
export function placedScreens(screens:Display[],tuning:ScreenTuning={}):PlacedScreen[] {
  return screens.length?foldScreens(measure(screens,tuning)):[]
}

// Each view frames independently. A spanning model has one world position
// even when it straddles the border between two different-sized surfaces.
export function positionKey(mode:Layout,id:string) {
  return mode==='span'?'span:'+id:id
}
export function surfacePoint(surface:Pick<Surface,'corners'>,point:Position=centered):Vec3 {
  const [a,b,c]=surface.corners
  const u=.5+point.x/100,v=.5+point.y/100
  const at=(i:number)=>a[i]+(b[i]-a[i])*u+(c[i]-a[i])*v
  return [at(0),at(1),at(2)]
}
export function actorPlacement(surface:Surface,point=centered) {
  const [x,y]=surfacePoint(surface,point)
  return {x,y}
}

export function extent(screens:Display[]) {
  const x=Math.min(...screens.map(s=>s.x)), y=Math.min(...screens.map(s=>s.y))
  const right=Math.max(...screens.map(s=>s.x+s.w)), bottom=Math.max(...screens.map(s=>s.y+s.h))
  return {x,y,w:right-x,h:bottom-y}
}

// The host uses device pixels, unaffected by each monitor's UI scale.
// A spanning installation keeps the primary's centre and scale as its origin.
// Independent framing instead centres the same instant on each monitor.
export function desktopLayout(screens:Display[],layout:Layout,selection:string,tuning:ScreenTuning={}) {
  if(!screens.length) throw Error('Windows 尚未报告显示器')
  const measured=measure(screens,tuning)
  const primary=screens[measured.primary]
  const posed=layout==='span' && screens.some(s=>{
    const t=measured.settings[s.id]
    return s!==primary && t && (t.xMm || t.offsetMm || t.zMm || t.yaw || t.pitch || t.roll)
  })
  const anchor=layout==='each' || posed?primary:selectedDisplay(screens,selection)
  const assigned=layout==='single'?[anchor]:screens
  const bounds=extent(assigned)
  const unit=(s:Display)=>Math.max(280/s.h,220/s.w)
  const origin=layout==='single'?anchor:primary
  const width=origin.w*unit(origin),height=origin.h*unit(origin)
  const scale=width/measured.mm[screens.indexOf(origin)].w
  const world=([x,y,z]:Vec3):Vec3=>[x*scale,y*scale,z*scale]
  const surfaces=layout==='span'
    ? foldScreens(measured).map(({id,corners:[a,b,c,d]})=>({
        id,corners:[world(a),world(b),world(c),world(d)] as Quad
      }))
    : assigned.map(s=>{
        const w=s.w*unit(s),h=s.h*unit(s)
        return {id:s.id,corners:rectCorners(-w/2,-h/2,w,h)}
      })
  const boxes=assigned.map(s=>({x:s.x-bounds.x,y:bounds.y+bounds.h-s.y-s.h,w:s.w,h:s.h}))
  // A legacy flat selection may still frame content to a secondary screen.
  // Keep that surface in primary coordinates instead of moving the whole rig.
  const fit=anchor===origin?flat(width,height)
    : tiled([{x:0,y:0,w:anchor.w,h:anchor.h}],[surfaces[assigned.indexOf(anchor)]])
  return {bounds,anchor,assigned,scale,topology:tiled(boxes,surfaces),fit}
}

export function renderScale(w:number,h:number,quality:'low'|'balanced'|'native',maxSize:number) {
  const budget=quality==='low'?3_000_000:quality==='balanced'?7_500_000:Infinity
  return Math.min(1,maxSize/Math.max(w,h),Math.sqrt(budget/(w*h)))
}
