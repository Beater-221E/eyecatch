// Bake a local PMX/PMD + VMD (or a packed performance) once for the Windows
// desktop. No textures, external downloads, WebView or user profile required.
import {readFileSync,mkdirSync,existsSync,writeFileSync} from 'node:fs'
import {basename,join} from 'node:path'
import {LoadingManager,TextureLoader,Texture} from 'three'
import {loadMmd} from '../src/scene/mmd.ts'
import {motionPack} from '../src/scene/motion-pack.ts'
import {natural} from '../src/scene/secondary-motion.ts'
import {poseId,encodePose,decodePose,validCache} from '../src/scene/pose-cache.ts'

const [model,motion,out='release/EyeCatch/Physics']=process.argv.slice(2)
if(!model||!motion||!(/\.pm[xd]$/i.test(model))) throw Error('node scripts/prebake.mjs model.pmx performance.vmd [directory]')
const manager=new LoadingManager()
const textures=new TextureLoader(manager)
textures.load=()=>new Texture()
manager.addHandler(/.*/,textures)
const read=path=>new File([readFileSync(path)],basename(path))
const {rig}=await loadMmd(await read(model).arrayBuffer(),basename(model),manager,async({key,bones,morphs,duration,compute})=>{
  const path=join(out,(await poseId(key))+'.bin')
  function verify() {
    const saved=decodePose(key,new Uint8Array(readFileSync(path)).buffer)
    if(!validCache(saved,bones,morphs,duration)) throw Error('无法验证预烘焙数据')
    return {cache:saved,state:'cached'}
  }
  if(existsSync(path)) {
    console.log('复用已有缓存',path)
    return verify()
  }
  const cache=await compute(natural,()=>{})
  if(!validCache(cache,bones,morphs,duration)) throw Error('动作缓存无效')
  mkdirSync(out,{recursive:true})
  const bytes=encodePose(key,cache)
  writeFileSync(path,bytes,{flag:'wx'})
  console.log({path,duration,steps:cache.steps,rotations:cache.rotations.length,bytes:bytes.length})
  return verify()
})
try {
  const {data,extra}=await motionPack(read(motion),'vmd')
  rig.bind(data,extra)
  let status
  await rig.prepare('auto',undefined,s=>status=s)
  if(status.state!=='cached') throw Error(status.message??'未找到可解算的骨骼链')
} finally {rig.dispose()}
