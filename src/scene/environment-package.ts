import {assetBuffer, assetPath, localBundle, zipSource, type Bundle} from './assets.ts'

const models=['glb','gltf','pmx','pmd']
const backgrounds=['hdr','exr','png','jpg','jpeg','webp']
const hex=/^#[a-f\d]{6}$/i

interface SceneOptions {
  version?:1
  model?:string
  background?:string
  scale?:number
  rotation?:number
  position?:[number,number,number]
  floor?:boolean
  lighting?:{color?:string,intensity?:number,ambient?:number}
}
export interface EnvironmentPackage {
  options:SceneOptions
  model?:Bundle
  image?:Pick<Bundle,'name'|'data'>
}

function parseOptions(bytes:Uint8Array):SceneOptions {
  const invalid=Error('请检查 scene.json 中的场景参数')
  if(bytes.length>64*1024) throw invalid
  let o:SceneOptions
  try { o=JSON.parse(new TextDecoder().decode(bytes)) }
  catch { throw invalid }
  const bounded=(v:unknown,min:number,max:number)=>typeof v==='number' && v>=min && v<=max
  const light=o?.lighting
  if(!o || typeof o!=='object' || Array.isArray(o) || (o.version!==undefined && o.version!==1) ||
    (o.model!==undefined && typeof o.model!=='string') ||
    (o.background!==undefined && typeof o.background!=='string') ||
    (o.floor!==undefined && typeof o.floor!=='boolean') ||
    (o.scale!==undefined && !bounded(o.scale,.01,100)) ||
    (o.rotation!==undefined && !bounded(o.rotation,-360,360)) ||
    (o.position!==undefined && (!Array.isArray(o.position) || o.position.length!==3 ||
      !o.position.every(v=>bounded(v,-5000,5000)))) ||
    (light!==undefined && (!light || typeof light!=='object' || Array.isArray(light) ||
      (light.color!==undefined && (typeof light.color!=='string' || !hex.test(light.color))) ||
      (light.intensity!==undefined && !bounded(light.intensity,0,10)) ||
      (light.ambient!==undefined && !bounded(light.ambient,0,10))))) throw invalid
  return o
}

const extension=(name:string)=>name.split('.').pop()!.toLowerCase()

export async function environmentPackage(file:File):Promise<EnvironmentPackage> {
  if(/(^|[\\/])scene\.json$/i.test(file.name)) {
    if(file.size>64*1024) throw Error('scene.json 过大')
    const options=parseOptions(new Uint8Array(await file.arrayBuffer()))
    if(options.model!==undefined || !options.background || !hex.test(options.background))
      throw Error('请将 scene.json 与引用的舞台和背景放入同一素材包')
    return {options}
  }
  if(!/\.zip$/i.test(file.name)) {
    const bundle=await localBundle(file,[...models,...backgrounds])
    return models.includes(extension(bundle.name)) ? {options:{},model:bundle} : {options:{},image:bundle}
  }
  const {names,read}=await zipSource(file)
  const manifest=names.find(n=>/(^|[\\/])scene\.json$/i.test(n))
  const options=manifest?parseOptions((await read([manifest]))[manifest]):{}
  const directory=manifest?.replaceAll('\\','/').split('/').slice(0,-1).join('/')??''
  function select(types:string[],path?:string) {
    if(path===undefined) {
      for(const type of types) {
        const found=names.find(n=>extension(n)===type)
        if(found) return found
      }
      return
    }
    const key=assetPath(directory+'/'+path)
    const selected=names.find(n=>assetPath(n)===key)
    if(!selected || /^(?:[\\/]|.*:)/.test(path) || !types.includes(extension(path)))
      throw Error('scene.json 引用的资源必须是包内有效的舞台或背景文件')
    return selected
  }
  // Never mistake a model texture for a backdrop.
  const model=options.model!==undefined || options.background===undefined ? select(models,options.model) : undefined
  const color=options.background && hex.test(options.background)
  const image=!color && (!model || options.background!==undefined) ? select(backgrounds,options.background) : undefined
  if(!model && !image && !color) throw Error('压缩包里没有可用的舞台或背景')
  const entries=await read(names.filter(n=>n===model || n===image ||
    (model && /\.(png|jpeg|jpg|bmp|webp|tga|sph|spa|bin)$/i.test(n))))
  const result:EnvironmentPackage={options}
  if(model) {
    const files=new Map<string,Uint8Array>()
    for(const [name,data] of Object.entries(entries)) if(name!==model) files.set(assetPath(name),data)
    result.model={name:model,data:assetBuffer(entries[model]),files}
  }
  if(image) result.image={name:image,data:assetBuffer(entries[image])}
  return result
}
