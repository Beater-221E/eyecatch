import {Vector3} from 'three'
import {preparePlane} from '../core/offAxis.ts'
import type {Quad,Vec3} from '../core/types.ts'
import type {Angles} from './orbit.ts'

export type Viewer={xMm:number,yMm:number,distanceMm:number}
export const defaultViewer:Viewer={xMm:0,yMm:0,distanceMm:600}
export function savedViewer(value:unknown):Viewer {
  const v=value as Partial<Viewer>|undefined
  const valid=(x:unknown,min:number,max:number):x is number=>typeof x==='number' && x>=min && x<=max
  return {xMm:valid(v?.xMm,-1500,1500)?v.xMm:0,yMm:valid(v?.yMm,-750,750)?v.yMm:0,
    distanceMm:valid(v?.distanceMm,250,2000)?v.distanceMm:defaultViewer.distanceMm}
}

export function viewerPoint(v:Viewer,scale=1):Vec3 {
  return [v.xMm*scale,v.yMm*scale,v.distanceMm*scale]
}

type Panel={corners:Quad}
export function invalidPlane(screens:readonly Panel[],eye:Vec3,scale=1) {
  return screens.findIndex(({corners})=>{
    const {a,n}=preparePlane(corners)
    // Leave room for tracking and keep the perspective preview finite.
    return new Vector3(...eye).sub(a).dot(n)<30*scale || corners.some(p=>p[2]>eye[2]-20*scale)
  })
}

// For the physical wall, intersect both camera rays with the seat plane
// before subtracting. The lens may be off to one side of the viewer.
export function viewerAt(center:Vec3,delta:Angles,neutral:Angles={yaw:0,pitch:0}):Vec3 {
  const [x,y,d]=center
  const bound=(a:number)=>Math.max(-1.4,Math.min(1.4,a))
  const a=bound(neutral.yaw),b=bound(neutral.pitch)
  const yaw=bound(neutral.yaw+delta.yaw),pitch=bound(neutral.pitch+delta.pitch)
  return [x+d*(Math.tan(yaw)-Math.tan(a)),y+d*(Math.tan(pitch)/Math.cos(yaw)-Math.tan(b)/Math.cos(a)),d]
}

// Intersect the head's travel with every screen's front half-space. The
// limiting plane scales one shared displacement, never one eye per viewport.
export function viewerMotion(screens:readonly Panel[],center:Vec3,physicalScale?:number) {
  const [cx,cy,d]=center
  const limits=screens.map(({corners})=>{
    const {a,n}=preparePlane(corners)
    const distance=new Vector3(...center).sub(a).dot(n)
    const margin=physicalScale?Math.max(0,Math.min(.95*distance,distance-30*physicalScale)):distance*.80
    return {n,margin}
  })
  return (sample:Vec3):Vec3=>{
    const x=sample[0]-cx,y=sample[1]-cy
    // The backdrop needs a bounded coverage area. A real seat, however,
    // should only be limited as it approaches a screen's plane.
    let travel=physicalScale?0:Math.hypot(x,y)/(d*.44)
    for(const {n,margin} of limits) {
      const approach=-(x*n.x+y*n.y)
      if(approach>0) travel=Math.max(travel,approach/margin)
    }
    // Linear in the normal range. Ease towards the boundary before the
    // frustum becomes grazing, especially with amplified tracking.
    if(travel<=.65) return [sample[0],sample[1],d]
    const k=(.65+.35*Math.tanh((travel-.65)/.35))/travel
    return [cx+x*k,cy+y*k,d]
  }
}

// Bound the projected footprint on a backdrop parallel to the primary panel.
// Fit once for the whole head-motion envelope to avoid a pulsing background.
export function backdropSize(panels:readonly Panel[],eye:Vec3,z:number) {
  const [cx,cy,d]=eye
  let w=0,h=0
  for(const {corners} of panels) for(const [x,y,depth] of corners) {
    const t=(d-z)/(d-depth)
    const travel=Math.abs(1-t)*d*.44
    w=Math.max(w,Math.abs(cx+(x-cx)*t)+travel)
    h=Math.max(h,Math.abs(cy+(y-cy)*t)+travel)
  }
  return {width:2*w,height:2*h}
}
