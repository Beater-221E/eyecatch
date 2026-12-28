import type { PhysicsInfo } from '../scene/pose-cache.ts'
import type { PhysicsMode } from '../scene/secondary-motion.ts'
import type { Display, Layout, Positions, ScreenTuning } from './layout.ts'
import type { Background, RenderProfile } from '../scene/render-profile.ts'
import type { Viewer } from './viewer.ts'
import type { Vec3 } from '../core/types.ts'

export type Model='hbs'|'dance'|'vrm'|'file'|`model-${string}`
export type Kind='model'|'motion'|'scene'|'preset'
export interface Entry {
  id:string,kind:Kind,name:string,ext:string,file:string,revision:string,entries:string[]
}
// Allow room above the head for the forward leap and raised hands.
export const fullBodySize=(model:Model,performanceId?:string)=>model==='dance'||performanceId ? .85 : 1
export interface Host {
  type:'host'
  studio?:boolean
  canWallpaper?:boolean
  resume?:{time:number,elapsed:number,playing:boolean,view:Preferences['view']}
  catalog?:Entry[]
  baked?:string[]
  displays:Display[]
  opened:boolean
  paused:boolean
  blocked:boolean
  active:boolean
  startup:boolean
  hbs:boolean
  dance?:boolean
  vrm:boolean
  problem:string
}
export interface Preferences {
  scene:number
  model:Model
  view:'auto'|'fixed'|'camera'
  layout:Layout
  target:string
  positions:Positions
  spanPoint?:{id:string,x:number,y:number}
  tuning:ScreenTuning
  viewer:Viewer
  fps:15|30|60|120|'system'
  physics?:PhysicsMode
  performanceId?:string
  environmentId?:string
  presetId?:string
  quality:'low'|'balanced'|'native'
  smart:boolean
  smoothing:number
  gain:number
  deadband:number
  hfov:number
  size:number
  turn:number
  depth:number
  background:Background
  profile:RenderProfile
  motion:number
  repeat:boolean
  rate:number
}
export interface Status {
  type:'status'
  prefs:Preferences
  name:string
  cel:boolean
  busy:boolean
  choices:string[]
  physics?:PhysicsInfo
  format?:'vrma'|'vmd'
  duration:number
  playing:boolean
}
export interface Progress {
  type:'progress'
  time:number
  fps:number
  camera:string
  playing:boolean
}
export type Event=Host|Status|Progress|{type:'preview',images:Record<string,string>,eye?:Vec3}|{type:'notice',message:string}|{type:'change',key:string,value:unknown}
interface Port {
  postMessage(data:unknown):void
  addEventListener(event:'message',listener:(e:{data:Event|{type:'missing',serial:string}})=>void):void
  addEventListener(event:'sharedbufferreceived',listener:(e:{getBuffer():ArrayBuffer,additionalData:{serial:string}})=>void):void
  releaseBuffer?(buffer:ArrayBuffer):void
}
const port=(window as Window & {chrome?:{webview?:Port}}).chrome?.webview
const waiting=new Map<string,(data?:ArrayBuffer)=>void>()
let counter=0
export const readModel=port?.releaseBuffer ? (path:string)=>new Promise<ArrayBuffer>((resolve,reject)=>{
  const serial=String(++counter)
  const timeout=setTimeout(()=>waiting.get(serial)?.(),45000)
  waiting.set(serial,data=>{
    clearTimeout(timeout)
    waiting.delete(serial)
    if(data) resolve(data)
    else reject(Error('无法读取本地素材，请检查文件是否完整'))
  })
  send({type:'model',serial,name:path.split('/').pop()})
}) : undefined
export function send(data:unknown) {port?.postMessage(data)}
export function connect(listener:(event:Event)=>void) {
  if(!port) return false
  port.addEventListener('message',e=>{
    if(e.data.type==='missing') waiting.get(e.data.serial)?.()
    else listener(e.data)
  })
  if(port.releaseBuffer) port.addEventListener('sharedbufferreceived',e=>{
    const buffer=e.getBuffer()
    try {waiting.get(e.additionalData.serial)?.(buffer.slice(0))}
    finally {port.releaseBuffer?.(buffer)}
  })
  send({type:'ready'})
  return true
}
