import type {Entry,Host,Kind,Model,Preferences,Status} from './bridge.ts'
import {detectMotionTracks} from '../scene/motion-pack.ts'

export type Option=[string,string]
export const builtins:Option[]=[['gallery','晨光花房'],['stage','霓虹舞台'],['plain','素色摄影棚']]

// The catalogue is authoritative. A file carried over the bridge is an
// in-memory representation of one directory, never a second menu entry.
const primary=(e:Entry)=>e.entries[0]?.split(/[\\/]/).pop()?.toLowerCase()
export function original(entry?:Entry) {
  if(entry?.kind!=='model') return
  switch(primary(entry)) {
    case 'hbs-v6.glb': return 'hbs'
    case 'hbs hatsune miku v6.pmx': return 'dance'
    case 'performer.vrm': return 'vrm'
  }
}
export function lookup(host:Host,kind:Kind,id?:string) {
  return host.catalog?.find(e=>e.kind===kind && e.id===id)
}
export function models(host:Host):[Model,string][] {
  const result:[Model,string][]=[]
  if(host.catalog) {
    for(const item of host.catalog) if(item.kind==='model') result.push([item.id as Model,item.name])
  } else {
    // Browser development preview without the Windows folder service.
    if(host.hbs) result.push(['hbs','初音未来 V6'])
    if(host.dance) result.push(['dance','初音 V6 · ビビデバ'])
    if(host.vrm) result.push(['vrm','茶味式 · VRM'])
  }
  return result
}

// Versions 1.6 and 2.0 stored a shortcut or the native ID of the loose file.
// Only migrate those known IDs. Existing folder selections keep their IDs.
async function oldId(kind:Kind,name:string) {
  const bytes=new TextEncoder().encode(name.toUpperCase())
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return kind+'-'+[...new Uint8Array(hash,0,12)].map(n=>n.toString(16).padStart(2,'0')).join('')
}
export async function migrateFolderIds(host:Host,p:Pick<Preferences,'model'|'performanceId'|'motion'|'presetId'>) {
  const items=host.catalog
  if(!items) return
  const dance=items.find(e=>e.kind==='motion' && primary(e)==='bibideba.vmd')
  if(!lookup(host,'model',p.model)) {
    for(const [key,file] of [['hbs','hbs-v6.glb'],['dance','hbs-v6.zip'],['vrm','performer.vrm']]) {
      if(p.model!==key && p.model!==await oldId('model',file)) continue
      const model=items.find(e=>original(e)===key)
      if(!model) continue
      if(p.model==='dance' && p.motion===0) p.performanceId=dance?.id
      p.model=model.id as Model
      break
    }
  }
  if(dance && p.performanceId && !lookup(host,'motion',p.performanceId) &&
    p.performanceId===await oldId('motion','bibideba.vmd')) p.performanceId=dance.id
  if(p.presetId && !lookup(host,'preset',p.presetId) && p.presetId===await oldId('preset','晨光.json'))
    p.presetId=items.find(e=>e.kind==='preset' && e.name==='晨光')?.id
}

export function compatible(entry:Entry,format:Status['format']) {
  if(entry.kind!=='motion' || !format) return false
  const re=format==='vmd'?/\.vmd$/i:/\.(vrma|bvh)$/i
  return re.test('.'+entry.ext) || entry.entries.some(name=>re.test(name))
}
export function trackSummary(entry:Entry,format:Status['format']) {
  if(entry.entries.some(n=>/(^|[\\/])motion\.json$/i.test(n))) return '自定义配套'
  const re=format==='vmd'?/\.vmd$/i:/\.(vrma|bvh)$/i
  const tracks=detectMotionTracks(entry.entries.filter(n=>re.test(n)))
  const names=[tracks.face && '表情',tracks.lip && '口型',tracks.eyes && '眼神'].filter(Boolean)
  return names.join(' · ')
}
export function motionList(host:Host,info:Status) {
  const result:Option[]=[['still','静立']]
  const library=host.catalog?.filter(e=>compatible(e,info.format))??[]
  const installed=info.prefs.performanceId
  info.choices.forEach((label,i)=>{
    if(installed && i===info.choices.length-1 && info.prefs.model!=='dance') return
    result.push([String(i),label])
  })
  for(const entry of library) result.push([entry.id,entry.name])
  return result
}
export function changed(previous:Host,current:Host,id?:string) {
  if(!id) return false
  const find=(host:Host)=>host.catalog?.find(e=>e.id===id)?.revision
  return find(previous)!==find(current)
}
