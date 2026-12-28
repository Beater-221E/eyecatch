import type { EyeSample, Vec3 } from '../core/types.ts'

export interface Calibration {
  hfovDeg: number
  deadbandDeg: number
  gain: number
  cameraAnchorMm: [number, number]
  mirror: boolean
  rotation: 0 | 90 | 180 | 270
  autoCenter: boolean
}
export const defaultCalibration: Calibration = {
  hfovDeg: 65, deadbandDeg: .45, gain: 2.5, cameraAnchorMm: [0, 0], mirror: true, rotation: 0, autoCenter: true
}
export function cameraGain(value:unknown):number {
  return typeof value==='number' && value>=.5 && value<=4 ? value : defaultCalibration.gain
}
export interface EyeSource {
  start(cal: Calibration): Promise<void>
  stop(): void
  poll(nowMs: number): EyeSample | null
}
type Point = { x:number; y:number; z:number }
export const bearingPlane: Vec3 = [0,0,500]

/** Direction from the lens to a virtual pivot between the two sides of the head.
 * Project onto a fixed plane so neither face scale nor apparent IPD drives depth.
 * Points arrive in left/right pairs from the worker, in normalized image units. */
export function estimateHeadBearing(points: readonly Point[], width: number, height: number,
  cal: Calibration, tMs: number): EyeSample | null {
  if (points.length!==6 || !(width>0 && height>0)) return null
  const invFocal = 2*Math.tan(cal.hfovDeg*Math.PI/360)
  let x=0,y=0
  for(let i=0;i<points.length;i+=2) {
    const a=points[i],b=points[i+1]
    if(!a || !b || ![a.x,a.y,a.z,b.x,b.y,b.z].every(Number.isFinite)) return null
    // The near temple projects farther from the pivot in a turned face.
    // Recover the midpoint ray with weights proportional to relative depth.
    // Landmark z, like x, is expressed in units of image width.
    const d=(a.z-b.z)*invFocal/2
    if(Math.abs(d)>.5 || Math.hypot((a.x-b.x)*width,(a.y-b.y)*height)<5) return null
    x+=(a.x+b.x-1+(a.x-b.x)*d)/2
    y+=(1-a.y-b.y-(a.y-b.y)*d)/2
  }
  const k=bearingPlane[2]*invFocal/3
  x*=k
  y*=k*height/width
  const a=-cal.rotation*Math.PI/180
  const p:Vec3=[
    (x*Math.cos(a)-y*Math.sin(a))*(cal.mirror?-1:1),
    x*Math.sin(a)+y*Math.cos(a),bearingPlane[2]
  ]
  return p.every(Number.isFinite) ? {source:'camera',p,confidence:1,tMs} : null
}

export function add(p: Vec3, q: Vec3): Vec3 { return [p[0]+q[0], p[1]+q[1], p[2]+q[2]] }
export function subtract(p: Vec3, q: Vec3): Vec3 { return [p[0]-q[0], p[1]-q[1], p[2]-q[2]] }
export function scale(p: Vec3, k: number): Vec3 { return [p[0]*k,p[1]*k,p[2]*k] }
export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max,x))
