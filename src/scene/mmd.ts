import { InterpolateLinear, SRGBColorSpace, type AnimationClip, type LoadingManager, type MeshToonMaterial,
  type BufferGeometry, type SkinnedMesh } from 'three'
import { MMDLoader, MMDAnimationHelper } from 'three-stdlib'
import { VRMUtils } from '@pixiv/three-vrm'
import { playable, type MmdRig } from './local-model.ts'
import { acceptsExpression, layers } from './motion-pack.ts'
import { detectChains,type PhysicsMode } from './secondary-motion.ts'
import { bakePose,posePlayer } from './pose-bake.ts'
import { fingerprint,obtainPose,type PoseCache,type PhysicsInfo } from './pose-cache.ts'
import { restRotation } from './hbs-rest.js'
import {planRig,type BulletRig,type MmdPhysics} from './bullet-rig.ts'
import {deferMmdMorphs} from './mmd-morphs.ts'

type MmdMesh=SkinnedMesh<BufferGeometry,MeshToonMaterial[]>
type MmdData={
  metadata:{vertexCount:number,morphCount:number}
  morphs:{type:number,name:string}[]
}
type Vmd={
  metadata:{name:string,motionCount:number,morphCount:number}
  motions:{boneName:string}[]
  morphs:{morphName:string}[]
}
// three-stdlib's public load() requires a path. Use its underlying buffer readers
// so the ZIP's file names never become network requests.
interface BufferReader {
  _getParser():{
    parsePmd(data:ArrayBuffer,convert:boolean):MmdData
    parsePmx(data:ArrayBuffer,convert:boolean):MmdData
    parseVmd(data:ArrayBuffer,convert:boolean):Vmd
  }
  meshBuilder:{build(data:MmdData,path:string):MmdMesh}
  animationBuilder:{build(vmd:unknown,mesh:MmdMesh):AnimationClip}
}

// The loader already compresses constant stretches on skeletal tracks. Baked
// rotations still come with a static position track for almost every joint.
// A joint's position can be omitted only when it stays at its rest offset.
function optimize(clip:AnimationClip,mesh:MmdMesh) {
  const keep=clip.tracks.filter(track=>{
    if(track.name.startsWith('.morphTargetInfluences[')) track.optimize()
    const key=/^\.bones\[(.+)\]\.position$/.exec(track.name)
    if(!key || track.times.length>2) return true
    const rest=mesh.skeleton.getBoneByName(key[1])?.position
    return !rest || !track.values.every((v,i)=>v===Math.fround(rest.getComponent(i%3)))
  })
  if(keep.length) clip.tracks=keep
}

export async function loadMmd(buffer:ArrayBuffer,name:string,manager:LoadingManager,obtain=obtainPose) {
  const loader=new MMDLoader(manager) as unknown as BufferReader
  const parser=loader._getParser()
  const pmx=/\.pmx$/i.test(name)
  const data=pmx ? parser.parsePmx(buffer,true) : parser.parsePmd(buffer,true)
  // A sparse PMX morph becomes a dense position buffer on both GPU and CPU.
  // Retain common facial shapes first on meshes that exceed the texture budget.
  const limit=Math.min(96,Math.floor(5_000_000/data.metadata.vertexCount))
  if(data.morphs.length>limit) {
    if(pmx) {
      const basic=(m:{name:string})=>Number(/^(まばたき|笑い|ウィンク右?|[あいうえおん]|にこり|怒り|困る|びっくり|なごみ)$/.test(m.name))
      data.morphs=data.morphs.filter(m=>m.type===1).sort((a,b)=>basic(b)-basic(a))
    }
    data.morphs=data.morphs.slice(0,limit)
    data.metadata.morphCount=data.morphs.length
  }
  let started=false,failed=false
  const ready=new Promise<void>(resolve=>{
    manager.onStart=()=>{started=true}
    manager.onLoad=()=>resolve()
    manager.onError=()=>{failed=true}
  })
  const mesh=loader.meshBuilder.build(data,'')
  const setMorphs=deferMmdMorphs(mesh)
  // Retain the animation reader without pinning the model loading manager
  // and the original ZIP texture data for the lifetime of the character.
  const animationBuilder=loader.animationBuilder
  if(started) await ready
  if(failed) {
    VRMUtils.deepDispose(mesh)
    throw Error('贴图读取失败，请检查模型包内的图片')
  }
  for(const material of mesh.material) {
    // MMD ambient colours are not a second layer of unlit emission.
    material.emissive.multiplyScalar(.10)
    material.color.multiplyScalar(.72)
    if(material.map) {
      material.map.colorSpace=SRGBColorSpace
      material.map.anisotropy=4
    }
  }
  let helper:MMDAnimationHelper|undefined
  let active:AnimationClip|undefined
  let last=-1
  const bones=mesh.skeleton.bones
  const detected=detectChains(bones)
  const physical=mesh.geometry.userData.MMD as MmdPhysics
  let plan:BulletRig|undefined
  const modelHash=detected.links.length || physical.constraints?.length?fingerprint(buffer).catch(()=>''):undefined
  const influences=mesh.morphTargetInfluences??[]
  let identity:Promise<string>|undefined
  let cache:PoseCache|undefined
  let state:PhysicsInfo['state']='off'
  let mode:PhysicsMode='off',sampler:ReturnType<typeof posePlayer>|undefined
  let table=detected
  let baking=false
  const rest=bones.map(bone=>bone.position.clone())
  if(data.metadata.vertexCount===124315 && mesh.material.length===35 &&
    mesh.material.some(m=>m.name==='HairBangs')) {
    for(const bone of bones) {
      const turn=restRotation(bone.name)
      if(turn) bone.rotation.copy(turn)
    }
  }
  const neutral=bones.map(b=>b.quaternion.clone())
  function resetPose() {
    bones.forEach((bone,i)=>{
      bone.position.copy(rest[i])
      bone.quaternion.copy(neutral[i])
    })
    mesh.morphTargetInfluences?.fill(0)
  }
  function detach() {
    if(!helper?.objects.has(mesh)) return
    const mixer=helper.objects.get(mesh)?.mixer
    mixer?.stopAllAction()
    mixer?.uncacheRoot(mesh)
    helper.remove(mesh)
    last=-1
  }
  function release() {
    detach()
    helper=undefined
    active=undefined
    sampler=cache=identity=undefined
    state='off'
  }
  function original(seconds:number) {
    if(!helper || !active || last===seconds) return
    if(!helper.objects.has(mesh)) helper.add(mesh,{animation:active,physics:false})
    const mixer=helper.objects.get(mesh)!.mixer!
    mixer.clipAction(active).time=last=seconds
    helper.update(0)
  }
  function restart() {
    detach()
    resetPose()
    last=-1
    // An offline bake may include facial keys beyond the body's VMD tracks.
    if(cache && mode!=='off' && (cache.morphs.length || cache.start.subarray(bones.length*7).some(Boolean))) setMorphs?.(true)
    sampler=cache && mode!=='off'?posePlayer(cache,bones,influences):undefined
  }
  const rig:MmdRig={
    async prepare(request,rebuild,report) {
      if(!active || !identity || (!table.links.length && !plan)) {report({state:'unsupported'});return}
      mode=request
      const motion=active
      const current=identity
      const engines={bullet:!!plan,light:table.links.length>0}
      const announce=()=>report({state:mode==='off'?'off':state,...engines,parameters:cache?.parameters,generated:cache?.generated})
      if(mode==='off' || (cache && !rebuild)) {restart();announce();return}
      report({state:'checking'})
      baking=true
      try {
        const key=await current
        const result=await obtain({key,bones:bones.length,morphs:influences.length,duration:motion.duration,rebuild,report,
          compute:async(parameters,progress)=>{
            if(current!==identity) throw new DOMException('已切换动作','AbortError')
            detach()
            resetPose()
            const native=plan && (parameters.solver!=='light'||!table.links.length)?plan:undefined
            const module=native?await import('./bullet.ts'):undefined
            if(current!==identity) throw new DOMException('已切换动作','AbortError')
            const solver=module && native?await module.bulletMotion(bones,table,native,parameters):undefined
            try {
              return await bakePose({bones,morphs:influences,duration:motion.duration,table,solver,
                parameters:{...parameters,solver:solver?'bullet':'light'},progress,
                sample:seconds=>{
                  if(current!==identity) throw new DOMException('已切换动作','AbortError')
                  original(seconds)
                }})
            } finally {solver?.dispose()}
          }})
        if(current===identity) {
          cache=result.cache
          state=result.state
          announce()
        }
      } catch(e) {
        if(current===identity) report({state:'error',...engines,message:e instanceof Error?e.message:'缓存不可用，请手动重新解算'})
      } finally {
        baking=false
        if(current===identity) restart()
      }
    },
    bind(bytes,extra={}) {
      let clip:AnimationClip,converted=false
      const next=new MMDAnimationHelper({sync:false})
      // AnimationBuilder adds the current bone offsets to each VMD translation.
      // Save the old pose until the new action is successfully bound.
      const before=bones.map(b=>({p:b.position.clone(),q:b.quaternion.clone()}))
      const morphs=mesh.morphTargetInfluences?.slice()
      try {
        const vmd=parser.parseVmd(bytes,true)
        resetPose()
        clip=animationBuilder.build(vmd,mesh)
        const targets=new Map(clip.tracks.map(t=>[t.name,t]))
        for(const layer of layers) {
          if(!extra[layer]) continue
          const part=parser.parseVmd(extra[layer],true)
          part.motions=part.motions.filter(m=>layer!=='lip' &&
            /^(?:[両左右两雙双]?[目眼]|(?:left|right)?eye[s]?)$/i.test(m.boneName))
          part.morphs=part.morphs.filter(m=>acceptsExpression(layer,m.morphName))
          part.metadata.motionCount=part.motions.length
          part.metadata.morphCount=part.morphs.length
          for(const track of animationBuilder.build(part,mesh).tracks) targets.set(track.name,track)
        }
        // Keep the body's duration. Short face takes hold their last value
        // and longer ones are sampled only up to the final body frame.
        clip.tracks=[...targets.values()]
        if(!playable(clip)) throw Error()
        optimize(clip,mesh)
        // Baked FK legs must drive the PMX deformation bones via grants.
        // MMD's default interpolant holds adjacent keys until the next frame.
        converted=vmd.metadata.name==='EyeCatch FK'
        if(converted) {
          next.enable('ik',false)
          for(const track of clip.tracks) track.setInterpolation(InterpolateLinear)
        }
        next.add(mesh,{animation:clip,physics:false})
      } catch {
        bones.forEach((bone,i)=>{
          bone.position.copy(before[i].p)
          bone.quaternion.copy(before[i].q)
        })
        morphs?.forEach((value,i)=>mesh.morphTargetInfluences![i]=value)
        throw Error('VMD 缺少能与当前角色匹配的骨骼或表情关键帧')
      }
      release()
      resetPose()
      setMorphs?.(clip.tracks.some(t=>t.name.startsWith('.morphTargetInfluences[')))
      helper=next
      active=clip
      // Respect explicitly authored cloth and hair on dense external VMDs.
      const authored=new Set(clip.tracks.filter(t=>t.times.length>2).map(t=>t.name))
      const animated=new Set(converted?[]:bones.flatMap((b,i)=>
        authored.has('.bones['+b.name+'].quaternion') || authored.has('.bones['+b.name+'].position')?[i]:[]))
      table={...detected,links:detected.links.filter(i=>!animated.has(i))}
      plan=planRig(physical,table,animated)
      if(modelHash && (table.links.length || plan)) {
        const parts=[bytes,...layers.map(k=>extra[k])]
        identity=Promise.all([modelHash,...parts.map(part=>part?fingerprint(part):'-')])
          .then(keys=>keys[0]?keys.join(':'):'').catch(()=>'')
      }
      last=-1
      return clip
    },
    clear() {
      release()
      resetPose()
      setMorphs?.(false)
    },
    sample(seconds) {
      if(baking || !active || last===seconds) return
      if(seconds<0) {restart();return}
      if(sampler) {sampler(seconds,mode);last=seconds}
      else original(seconds)
    },
    dispose:release
  }
  return {mesh,rig}
}
