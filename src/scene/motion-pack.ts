import { assetBuffer, assetPath, localBundle, zipSource } from './assets.ts'

export const layers=['face','lip','eyes'] as const
export type Layer=typeof layers[number]
type Tracks=Partial<Record<'body'|Layer,string>>
export type MotionLayers=Partial<Record<Layer,ArrayBuffer>>

// Only copy the intended channels from sidecars exported as whole-body motions.
// A general face pass can include visemes and eyelids. More specific files win.
export function acceptsExpression(layer:Layer,name:string) {
  if(layer==='face') return true
  if(layer==='eyes') return /eye|blink|look|wink|gaze|目|眼|瞳|まばたき|瞬き|ウィンク|ウインク|笑い|なごみ/i.test(name)
  return /^(?:[あいうえおんアイウエオン]|[aiueo]|aa|ih|ou|ee|oh)[0-9０-９_]*$|mouth|jaw|lip|viseme|口|舌|嘴|歯|リップ/i.test(name)
}

const labels={
  face:/表情|顔|脸部|臉部|フェイス|\b(?:face|facial|expressions?|morphs?)\b/i,
  lip:/口型|口形|嘴型|嘴形|口[パぱ][クく]|リップ(?:シンク)?|\b(?:lips?(?:\s*sync)?|mouth|visemes?)\b/i,
  eyes:/目線|視線|视线|眼神|眼睛|眨眼|まばたき|瞬き|\b(?:eyes?|gaze|look\s*at|blink)\b/i,
  body:/全身|身体|身體|動作|动作|モーション|ダンス|\b(?:body|motion|dance)\b/i
}
const excluded=/カメラ|相机|鏡頭|镜头|摄像|摄影|照明|灯光|燈光|\b(?:camera|cam|lights?|lighting)\b/i
const words=(name:string)=>name.normalize('NFKC').replace(/([a-z])([A-Z][a-z])/g,'$1 $2')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const role=(text:string)=>layers.find(key=>labels[key].test(text))
const clean=(text:string)=>[...layers,'body' as const].reduce((s,k)=>s.replace(labels[k],''),text)
  .replace(/\s+/g,'').toLowerCase()

function describe(path:string) {
  const parts=path.replaceAll('\\','/').split('/')
  const leaf=parts.pop()!
  const ext=leaf.split('.').pop()!.toLowerCase()
  const text=words(leaf.slice(0,-ext.length-1))
  const folder=words(parts.at(-1)??'')
  const folderStem=clean(folder)
  const inRoleFolder=!folderStem
  const type=role(text)??(inRoleFolder?role(folder):undefined)
  const dir=assetPath(parts.join('/'))
  const parent=assetPath(parts.slice(0,-1).join('/'))
  return {path,ext,type,dir,parent,scope:inRoleFolder?parent:dir,folderStem,stem:clean(text),
    body:labels.body.test(text)||labels.body.test(folder),excluded:excluded.test(text)||excluded.test(folder)}
}

/** Returned paths are unchanged so the desktop index and ZIP reader can share this matcher. */
export function detectMotionTracks(names:readonly string[],explicitBody?:string):Tracks {
  const entries=names.filter(n=>/\.(vmd|vrma|bvh)$/i.test(n)).map(describe).filter(e=>!e.excluded)
  const bodies=entries.filter(e=>!e.type)
  const main=explicitBody?describe(explicitBody):
    bodies.find(e=>e.body)??bodies[0]??(entries.length===1?entries[0]:undefined)
  if(!main) return {}
  const result:Tracks={body:main.path}
  const ext=main.ext==='bvh'?'vrma':main.ext
  for(const key of layers) {
    let best=0
    for(const entry of entries) {
      if(entry.path===main.path || entry.ext!==ext || entry.type!==key) continue
      const exact=entry.stem!=='' && entry.stem===main.stem
      // Keep other dances' tracks separate, even in collections with many "body.vmd" files.
      const nested=entry.folderStem===main.stem && entry.parent===main.dir
      if(entry.scope!==main.scope && entry.scope!==main.dir && entry.dir!==main.scope && !nested) continue
      if(!exact && entry.stem && (bodies.length>1 || main.stem)) continue
      const score=1+Number(entry.dir===main.dir)+2*Number(exact)
      if(score>best) {result[key]=entry.path;best=score}
    }
  }
  return result
}

function manifestTracks(raw:Uint8Array,manifest:string,names:string[]) {
  let json
  try {
    if(raw.length>65536) throw Error()
    json=JSON.parse(new TextDecoder().decode(raw))
    if(!json || typeof json!=='object' || Array.isArray(json)) throw Error()
  } catch {throw Error('motion.json 格式无效')}
  const dir=manifest.replaceAll('\\','/').replace(/[^/]+$/,'')
  const available=new Map(names.map(n=>[assetPath(n),n]))
  const selected:Tracks={}
  const disabled:Layer[]=[]
  for(const key of ['body',...layers] as const) {
    const path=json[key]
    if(path===undefined) continue
    if(key!=='body' && path===false) {disabled.push(key);continue}
    const file=typeof path==='string' && !/^[\\/]|:/.test(path) && available.get(assetPath(dir+path))
    if(!file) throw Error('motion.json 找不到对应的动作文件 '+key)
    selected[key]=file
  }
  return {selected,disabled}
}

export async function motionPack(file:File,format:'vmd'|'vrma') {
  const types=format==='vmd'?['vmd']:['vrma','bvh']
  const extra:MotionLayers={}
  if(!/\.zip$/i.test(file.name)) {
    const {name,data}=await localBundle(file,types)
    return {name,data,extra}
  }
  const archive=await zipSource(file)
  const names=types.flatMap(t=>archive.names.filter(n=>n.toLowerCase().endsWith('.'+t)))
  const manifests=archive.names.filter(n=>/(^|[\\/])motion\.json$/i.test(n))
  const manifest=manifests.find(n=>!/[\\/]/.test(n))??manifests[0]
  const {selected:pinned,disabled}=manifest?manifestTracks((await archive.read([manifest]))[manifest],manifest,names)
    : {selected:{} as Tracks,disabled:[]}
  const sidecars=layers.map(key=>pinned[key])
  const tracks={...detectMotionTracks(names.filter(n=>!sidecars.includes(n)),pinned.body),...pinned}
  for(const layer of disabled) delete tracks[layer]
  const name=tracks.body
  if(!name) throw Error('压缩包里没有可用的 '+types.join('、').toUpperCase()+' 动作文件')
  const files=await archive.read(Object.values(tracks))
  function data(path:string) {
    const bytes=files[path]
    if(!bytes?.byteLength) throw Error('动作文件无效 '+path)
    return assetBuffer(bytes)
  }
  for(const layer of layers) {
    const path=tracks[layer]
    if(!path) continue
    if(!path.toLowerCase().endsWith('.'+format)) throw Error('配套表情应使用 '+format.toUpperCase()+' 文件')
    extra[layer]=data(path)
  }
  return {name,data:data(name),extra}
}
