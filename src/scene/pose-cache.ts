import {natural,settings,type Dynamics} from './secondary-motion.ts'
export interface PoseCache {
  version:1
  duration:number
  steps:number
  parameters:Dynamics
  start:Float32Array
  rotations:Track[]
  positions:Track[]
  morphs:Track[]
  generated:number
}
export interface Track {index:number,values:Float32Array}
export type PhysicsInfo={
  bullet?:boolean
  light?:boolean
  state:'checking'|'baking'|'cached'|'baked'|'off'|'error'|'memory'|'unsupported'
  progress?:number
  parameters?:Dynamics
  generated?:number
  message?:string
}

export async function fingerprint(bytes:ArrayBuffer) {
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')
}

// Optional offline bakes stay beside the Windows EXE, outside the public web
// tree and the distributable. An explicit user rebuild in IndexedDB wins.
export async function poseId(key:string) {
  return 'pose-'+await fingerprint(new TextEncoder().encode(key).buffer)
}
export function encodePose(key:string,cache:PoseCache) {
  const data:Uint8Array[]=[]
  const json=JSON.stringify({key,cache},(_,v)=>{
    if(!(v instanceof Float32Array)) return v
    data.push(new Uint8Array(v.buffer,v.byteOffset,v.byteLength))
    return {floats:v.length}
  })
  const header=new TextEncoder().encode(json)
  let offset=4+Math.ceil(header.length/4)*4
  const result=new Uint8Array(offset+data.reduce((n,d)=>n+d.byteLength,0))
  new DataView(result.buffer).setUint32(0,header.length,true)
  result.set(header,4)
  for(const entry of data) {result.set(entry,offset);offset+=entry.length}
  return result
}
export function decodePose(key:string,bytes:ArrayBuffer):PoseCache {
  const len=new DataView(bytes).getUint32(0,true)
  if(len>1024*1024 || len>bytes.byteLength-4) throw Error('预烘焙文件头无效')
  let offset=4+Math.ceil(len/4)*4
  const file=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,4,len)),(_,v)=>{
    if(!v || !Number.isSafeInteger(v.floats)) return v
    const data=new Float32Array(bytes,offset,v.floats)
    offset+=data.byteLength
    return data
  })
  if(file.key!==key || offset!==bytes.byteLength) throw Error('预烘焙文件与动作不匹配')
  return file.cache
}
let offline:((key:string)=>Promise<PoseCache|undefined>)|undefined
export function offlineBakes(ids:string[],read:(name:string)=>Promise<ArrayBuffer>) {
  const available=new Set(ids)
  offline=async key=>{
    const id=await poseId(key)
    if(available.has(id)) return decodePose(key,await read(id))
  }
}

let database:Promise<IDBDatabase>|undefined
async function store() {
  return database??=new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('eyecatch-motion-physics',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('poses')
    request.onerror=()=>{database=undefined;reject(request.error)}
    request.onsuccess=()=>{
      request.result.onversionchange=()=>{request.result.close();database=undefined}
      resolve(request.result)
    }
  })
}
export async function readPose(key:string) {
  const db=await store()
  return new Promise<PoseCache|undefined>((resolve,reject)=>{
    const request=db.transaction('poses').objectStore('poses').get(key)
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}
export async function savePose(key:string,data:PoseCache) {
  const db=await store()
  // A replacement is atomic. Do not evict other dances, even on a quota error.
  return new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('poses','readwrite')
    tx.objectStore('poses').put(data,key)
    tx.oncomplete=()=>resolve()
    tx.onabort=()=>reject(tx.error)
  })
}
export function validCache(data:PoseCache,bones:number,morphs:number,duration:number) {
  if(!data || data.version!==1 || data.duration!==duration || !Number.isInteger(data.steps) ||
    data.steps<1 || data.steps>54000 || !(data.start instanceof Float32Array) ||
    data.start.length!==bones*7+morphs || !data.start.every(Number.isFinite)) return false
  const valid=(tracks:Track[],count:number,stride:number)=>Array.isArray(tracks) && tracks.length<=count &&
    tracks.every(t=>t && Number.isInteger(t.index) && t.index>=0 && t.index<count &&
      t.values instanceof Float32Array && t.values.length===stride*(data.steps+1) && t.values.every(Number.isFinite))
  return valid(data.rotations,bones,4) && valid(data.positions,bones,3) && valid(data.morphs,morphs,1)
}

// The studio and wallpaper share one origin. Check storage inside the lock,
// so opening the other surface cannot schedule a second bake of the same pair.
export async function exclusive<T>(key:string,fn:()=>Promise<T>) {
  return globalThis.navigator?.locks? navigator.locks.request('eyecatch-physics-'+key,fn):fn()
}

interface BakeRequest {
  key:string
  bones:number
  morphs:number
  duration:number
  rebuild?:Dynamics
  report:(info:PhysicsInfo)=>void
  compute:(parameters:Dynamics,progress:(percent:number)=>void)=>Promise<PoseCache>
}
export async function obtainPose({key,bones,morphs,duration,rebuild,report,compute}:BakeRequest) {
  if(!key) throw Error('当前环境无法识别动作缓存')
  return exclusive(key,async()=>{
    if(!rebuild) {
      const saved=await readPose(key)??await offline?.(key)
      if(saved!==undefined) {
        if(!validCache(saved,bones,morphs,duration)) throw Error('缓存无法读取，请手动重新解算')
        return {cache:saved,state:'cached' as const}
      }
      if(localStorage.getItem('physics.done.'+key)) throw Error('未找到上次结果，点击重新解算可恢复')
    }
    const prefKey='physics.defaults.'+key.split(':')[0]
    let defaults=natural
    try {defaults=settings(JSON.parse(localStorage.getItem(prefKey)??'{}')??{})} catch { /* use built-in defaults */ }
    const parameters=settings(rebuild??defaults)
    report({state:'baking',progress:0,parameters})
    const cache=await compute(parameters,progress=>report({state:'baking',progress,parameters}))
    if(!validCache(cache,bones,morphs,duration)) throw Error('动作包含无效骨骼数据')
    let state:'memory'|'baked'='baked'
    try {await savePose(key,cache)} catch {state='memory'}
    try {
      localStorage.setItem('physics.done.'+key,'1')
      if(rebuild) localStorage.setItem(prefKey,JSON.stringify(parameters))
    } catch { /* the stored pose is sufficient */ }
    return {cache,state}
  })
}
