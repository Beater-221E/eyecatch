import { unzip } from 'fflate'

const maxBytes = 192 * 1024 * 1024
export type Bundle={name:string,data:ArrayBuffer,files:Map<string,Uint8Array>}
// fflate usually allocates one whole buffer per file. Avoid duplicating large
// model and motion payloads unless a view also covers unrelated archive data.
export function assetBuffer(bytes:Uint8Array) {
  return bytes.buffer instanceof ArrayBuffer && bytes.byteLength===bytes.buffer.byteLength
    ? bytes.buffer : bytes.slice().buffer
}

export function assetPath(path:string) {
  const parts:string[]=[]
  for(const part of path.replaceAll('\\','/').split('/')) {
    if(!part || part==='.') continue
    if(part==='..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/').normalize('NFC').toLowerCase()
}

// Inspect the directory first. Inflate only the requested files, even when
// an archive also contains alternative motions, large textures or previews.
export async function zipSource(file:File) {
  if (file.size>maxBytes) throw Error('请选择小于 192 MB 的文件')
  const archive=new Uint8Array(await file.arrayBuffer())
  const decoder=new TextDecoder('shift_jis')
  const extract=(filter:(entry:{name:string,originalSize:number})=>boolean)=>
    new Promise<Record<string,Uint8Array>>((resolve,reject)=>{
      unzip(archive,{filenameDecoder:b=>decoder.decode(b),filter},(err,result)=>err?reject(Error('无法打开 ZIP 文件')):resolve(result))
    })
  const sizes=new Map<string,number>()
  await extract(({name,originalSize})=>{
    if(!/(^|[\\/])(__MACOSX[\\/]|\._)|[\\/]$/i.test(name) && originalSize<=maxBytes)
      sizes.set(name,(sizes.get(name)??0)+originalSize)
    return false
  })
  let total=0,count=0
  async function read(paths:readonly string[]) {
    const selected=new Set(paths)
    for(const path of selected) {
      if(!sizes.has(path)) throw Error('压缩包中找不到 '+path)
      total+=sizes.get(path)!
    }
    count+=selected.size
    if(count>512 || total>maxBytes) throw Error('素材解压后超过 192 MB 或 512 个文件')
    return extract(e=>selected.has(e.name) && e.originalSize<=maxBytes)
  }
  return {names:[...sizes.keys()],read}
}

export async function localBundle(file: File, types:string[]):Promise<Bundle> {
  if (file.size>maxBytes) throw Error('请选择小于 192 MB 的文件')
  const accepts=(s:string)=>types.some(t=>s.toLowerCase().endsWith('.'+t))
  if(accepts(file.name)) return {name:file.name,data:await file.arrayBuffer(),files:new Map()}
  const list=types.map(t=>'.'+t).join('、')
  if(!/\.zip$/i.test(file.name)) throw Error('请选择 '+list+' 或 ZIP 文件')
  const {names,read}=await zipSource(file)
  const candidates=names.filter(accepts)
  const name=candidates.find(n=>/vrm[ _-]*1(\.0)?\.vrm$/i.test(n))
    ??candidates.find(n=>/HBS Hatsune Miku V6\.pmx$/i.test(n))
    ??types.map(t=>candidates.find(n=>n.toLowerCase().endsWith('.'+t))).find(Boolean)
  if(!name) throw Error('压缩包里没有可用的 '+list+' 文件')
  const textures=/\.(pmx|pmd|gltf|glb)$/i.test(name)
  const entries=await read(names.filter(n=>n===name || (textures && /\.(png|jpeg|jpg|bmp|webp|tga|sph|spa|bin)$/i.test(n))))
  const files=new Map<string,Uint8Array>()
  for(const [path,bytes] of Object.entries(entries)) if(path!==name) files.set(assetPath(path),bytes)
  if(!entries[name]?.byteLength) throw Error('压缩包中的素材无效')
  return {name,data:assetBuffer(entries[name]),files}
}

export async function localAsset(file:File,type:'vrm'|'vrma') {
  return (await localBundle(file,[type])).data
}

// Both formats are self-contained GLB files. Reject external dependencies before
// GLTFLoader can issue network requests for buffers or images.
export function validateAsset(data: ArrayBuffer, type: 'vrm' | 'vrma') {
  const view = new DataView(data)
  const error = Error(type === 'vrm' ? '请选择有效的 VRM 角色模型' : '请选择有效的 VRMA 动作')
  if (data.byteLength < 20 || data.byteLength > maxBytes || view.getUint32(0,true) !== 0x46546c67 ||
      view.getUint32(4,true) !== 2 || view.getUint32(8,true) !== data.byteLength ||
      view.getUint32(16,true) !== 0x4e4f534a) throw error
  let json
  try { json = JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,view.getUint32(12,true)))) }
  catch { throw error }
  const ext = json?.extensions
  if (type === 'vrm' ? !ext?.VRMC_vrm && !ext?.VRM : !ext?.VRMC_vrm_animation) throw error
  for (const item of [...json.buffers ?? [], ...json.images ?? []]) {
    if (item.uri != null && !/^data:/i.test(item.uri)) throw Error('仅支持内嵌贴图和数据的文件')
  }
}
