import { AnimationMixer, Box3, Group, LinearFilter, LinearMipmapLinearFilter, LoadingManager, Mesh, Vector3,
  type AnimationAction, type AnimationClip, type Texture } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm'
import {
  createVRMAnimationClip, VRMAnimationLoaderPlugin, VRMLookAtQuaternionProxy, type VRMAnimation
} from '@pixiv/three-vrm-animation'
import { localBundle, validateAsset } from './assets.ts'
import { loadLocalModel, playable, restFocus, type LocalModel } from './local-model.ts'
import { acceptsExpression, layers, motionPack } from './motion-pack.ts'
import { gesturePose, playShow } from './show.ts'
import type {Dynamics,PhysicsMode} from './secondary-motion.ts'
import type {PhysicsInfo} from './pose-cache.ts'
import {vrmSprings} from './vrm-bake.ts'
import { createCelLook } from './cel.ts'

const motions = ['dance','idle','talking'] as const
const manager = new LoadingManager().setURLModifier(url=>{
  if (!/^(blob|data):/.test(url)) throw Error('角色和动作必须包含全部资源')
  return url
})
const models = new GLTFLoader(manager).register(p=>new VRMLoaderPlugin(p))
const animations = new GLTFLoader(manager).register(p=>new VRMAnimationLoaderPlugin(p))

async function fetchAsset(path: string) {
  const res = await fetch(path,{mode:'same-origin'})
  if (!res.ok || res.headers.get('Content-Type')?.includes('text/html')) {
    if (path.endsWith('.glb')) throw Error('本机没有找到高精度展示模型')
    if (path.endsWith('.vrm')) throw Error('请选择本机的 VRM 模型或 ZIP 模型包')
    throw Error('无法读取内置动作')
  }
  return res.arrayBuffer()
}

async function readMotion(data: ArrayBuffer, allowPose=false): Promise<VRMAnimation> {
  validateAsset(data,'vrma')
  const gltf = await animations.parseAsync(data,'')
  const animation = gltf.userData.vrmAnimations?.[0] as VRMAnimation | undefined
  if (!animation || !Number.isFinite(animation.duration) || animation.duration<0 || (!allowPose && !animation.duration))
    throw Error('文件没有可播放的动作')
  return animation
}

function bindClip(animation: VRMAnimation, vrm: VRM) {
  const clip = createVRMAnimationClip(animation,vrm)
  if (!playable(clip)) throw Error('动作与当前角色不兼容')
  return clip
}

async function vrmMotion(file:File,vrm:VRM) {
  const {name,data,extra}=await motionPack(file,'vrma')
  const clip=/\.bvh$/i.test(name) ? (await import('./bvh.ts')).bvhClip(data,vrm)
    : createVRMAnimationClip(await readMotion(data),vrm)
  if(!clip.tracks.length) throw Error('动作与当前角色不兼容')
  const tracks=new Map(clip.tracks.map(t=>[t.name,t]))
  for(const layer of layers) {
    if(!extra[layer]) continue
    const part=await readMotion(extra[layer],true)
    part.humanoidTracks.translation.clear()
    for(const key of part.humanoidTracks.rotation.keys())
      if(layer==='lip' || (key!=='leftEye' && key!=='rightEye')) part.humanoidTracks.rotation.delete(key)
    if(layer==='lip') part.lookAtTrack=null
    const {preset,custom}=part.expressionTracks
    for(const key of preset.keys()) if(!acceptsExpression(layer,key)) preset.delete(key)
    for(const key of custom.keys()) if(!acceptsExpression(layer,key)) custom.delete(key)
    for(const track of createVRMAnimationClip(part,vrm).tracks) tracks.set(track.name,track)
  }
  clip.tracks=[...tracks.values()]
  if(!playable(clip)) throw Error('动作与当前角色不兼容')
  const blink=['blink','blinkLeft','blinkRight'].some(key=>{
    const track=vrm.expressionManager?.getExpressionTrackName(key)
    return track && tracks.has(track)
  })
  return {name,clip,blink}
}

// The static mesh uses no motion files, mixer, expressions or spring simulation.
class HbsDisplay {
  readonly source = 'hbs'
  readonly choices:string[]=[]
  readonly format=undefined
  duration(_index:number) { return 0 }
  readonly name = '初音未来 V6'
  readonly author = 'HB-Squiddy · 设计 LAM'
  readonly mount = new Group()
  readonly focus:Vector3
  readonly cel: ReturnType<typeof createCelLook>
  private height: number
  private foot: number
  constructor(scene: Group) {
    const box = new Box3().setFromObject(scene)
    this.height = box.max.y-box.min.y
    this.foot = box.min.y
    if (!Number.isFinite(this.height) || this.height < .01) throw Error('高精度模型的尺寸无效')
    const eyes=new Box3(),vertex=new Vector3()
    scene.traverse(mesh=>{
      if (!(mesh instanceof Mesh)) return
      if (mesh.material.map) mesh.material.map.anisotropy = 4
      // All 35 materials share POSITION. Only the Eye primitive's indices
      // select the irises. Include node transforms before attaching the mount.
      const {index,attributes}=mesh.geometry
      if (mesh.material.name!=='Eye' || !index) return
      for (let i=0;i<index.count;i++) {
        vertex.fromBufferAttribute(attributes.position,index.getX(i)).applyMatrix4(mesh.matrixWorld)
        eyes.expandByPoint(vertex)
      }
    })
    this.focus=eyes.isEmpty()?restFocus(box):eyes.getCenter(new Vector3())
    this.cel = createCelLook(scene)
    this.mount.add(scene)
  }
  update(_time: number, _index: number, size: number) {
    const scale = 216 * size / this.height
    this.mount.scale.setScalar(scale)
    this.mount.position.y = -104-this.foot*scale
  }
  dispose() {
    this.mount.removeFromParent()
    this.cel.dispose()
    VRMUtils.deepDispose(this.mount)
  }
}

export type StagePlayer = Performer | HbsDisplay | LocalModel

export class Performer {
  readonly cel=undefined
  readonly choices=['律动舞步','放松待机','交谈手势','开场表演']
  readonly format='vrma'
  readonly source: 'vrm' | 'file'
  readonly mount = new Group()
  readonly focus:Vector3
  readonly name: string
  readonly author: string
  readonly version: string
  private vrm: VRM
  private mixer: AnimationMixer
  private clips: AnimationClip[]
  private ensemble: AnimationAction[]
  private pose: ReturnType<typeof gesturePose>
  private last = -1
  private active = -2
  private request = 0
  private springs?:ReturnType<typeof vrmSprings>
  private managed=false
  private customBlink = false
  private customClip?: AnimationClip
  duration(index:number) {
    if(index<0) return 0
    return index===3 ? 16 : (this.clips[index] ?? this.customClip)?.duration ?? 0
  }
  private autoBlink = true
  private height: number
  private foot: number

  constructor(vrm: VRM, library: VRMAnimation[], local: boolean,model?:ArrayBuffer) {
    this.source = local ? 'file' : 'vrm'
    this.vrm = vrm
    const meta = vrm.meta
    this.name = (meta.metaVersion === '1' ? meta.name : meta.title) || '本地角色'
    this.author = (meta.metaVersion === '1' ? meta.authors.join(' / ') : meta.author) || ''
    this.version = meta.metaVersion === '1' ? 'VRM 1.0' : 'VRM 0.x'
    VRMUtils.rotateVRM0(vrm)
    VRMUtils.removeUnnecessaryVertices(vrm.scene)
    VRMUtils.combineSkeletons(vrm.scene)
    // Full-body views minify large VRoid textures. Filter detail across mip
    // levels so strands of hair and facial features don't shimmer as eyes move.
    for (const material of vrm.materials ?? []) {
      for (const key of ['map','shadeMultiplyTexture','normalMap','emissiveMap'] as const) {
        const texture = (material as Partial<Record<typeof key,Texture>>)[key]
        if (texture?.minFilter !== LinearFilter || !texture.image || 'isCompressedTexture' in texture) continue
        texture.minFilter = LinearMipmapLinearFilter
        texture.generateMipmaps = true
        texture.needsUpdate = true
      }
    }
    // Long hair and outstretched hands can move outside bind-pose bounds.
    vrm.scene.traverse(node=>node.frustumCulled = false)
    if (vrm.lookAt) {
      const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt)
      proxy.name = 'VRMLookAtQuaternionProxy'
      vrm.scene.add(proxy)
    }
    vrm.scene.updateMatrixWorld(true)
    const box = new Box3().setFromObject(vrm.scene)
    this.height = box.max.y - box.min.y
    this.foot = box.min.y
    if (!Number.isFinite(this.height) || this.height < .01) throw Error('角色模型没有可见的几何体')
    this.focus=restFocus(box,{
      leftEye:vrm.humanoid.getRawBoneNode('leftEye'),
      rightEye:vrm.humanoid.getRawBoneNode('rightEye'),
      head:vrm.humanoid.getRawBoneNode('head')
    })
    this.mount.add(vrm.scene)
    this.mixer = new AnimationMixer(vrm.scene)
    this.clips = library.map(animation=>bindClip(animation,vrm))
    this.ensemble = this.clips.map(clip=>this.mixer.clipAction(clip))
    this.pose = gesturePose(vrm)
    if(model) this.springs=vrmSprings(vrm,model)
  }

  async preparePhysics(mode:PhysicsMode,rebuild:Dynamics|undefined,report:(value:PhysicsInfo)=>void,index:number) {
    if(!this.springs) {report({state:'unsupported'});return}
    this.managed=true
    const clips=index===3?this.clips:[this.clips[index]??this.customClip!]
    const generation=this.request
    this.active=-2
    await this.springs.prepare(index,clips,this.duration(index),mode,rebuild,report,t=>{
      if(generation!==this.request) throw new DOMException('已切换动作','AbortError')
      this.update(t,index,1)
    })
    this.active=-2
    this.last=-1
  }

  async loadMotion(file: File) {
    const request=++this.request
    const {name,clip,blink}=await vrmMotion(file,this.vrm)
    if(request!==this.request) throw new DOMException('已切换动作','AbortError')
    if (this.customClip) this.mixer.uncacheClip(this.customClip)
    this.customClip = clip
    this.choices[4]=name.split(/[/\\]/).pop()!
    this.customBlink = blink
    this.active = -2
  }

  clearMotion() {
    this.request++
    if(this.customClip) this.mixer.uncacheClip(this.customClip)
    this.customClip=undefined
    this.customBlink=false
    this.choices.length=4
    if(this.active===4) this.active=-2
  }

  update(t: number, index: number, size: number) {
    const vrm = this.vrm
    const show = index === 3
    // Freeze the first relaxed idle pose instead of exposing the VRM T-pose.
    const still=index<0
    if(still) t=0
    const clip = still ? this.clips[1] : this.clips[index] ?? this.customClip ?? this.clips[0]
    if (index !== this.active) {
      this.mixer.stopAllAction()
      vrm.expressionManager?.resetValues()
      vrm.lookAt?.reset()
      if (show) this.ensemble.forEach(action=>action.reset().play())
      else this.mixer.clipAction(clip).reset().setEffectiveWeight(1).play()
      this.active = index
      this.last = -1
      this.autoBlink = !still && (show || clip !== this.customClip || !this.customBlink)
    }
    const scale = 216 * size / this.height
    this.mount.scale.setScalar(scale)
    this.mount.position.y = -104 - this.foot * scale
    if (this.last === t) return
    const dt = t - this.last
    const jump = this.last < 0 || dt < 0 || dt > .25
    this.last = t
    // Sample the shared scene clock exactly once, independent of viewport count.
    if (show) playShow(vrm,this.mixer,this.ensemble,t,this.pose)
    else this.mixer.setTime(Math.min(t,Math.max(0,clip.duration-.00001)))
    if(still) {
      vrm.expressionManager?.resetValues()
      vrm.lookAt?.reset()
    }
    if (this.autoBlink) {
      const blink = Math.max(0, 1 - Math.abs(t % 4.1 - 3.7) / .085)
      vrm.expressionManager?.setValue('blink',blink)
    }
    // VRM spring joints and colliders use metres. Apply the installation's mm
    // transform only when Three renders, never during hair/cloth simulation.
    this.mount.matrixWorldAutoUpdate = false
    this.mount.matrixWorld.identity()
    try {
      if(this.managed && this.springs && !this.springs.offline) {
        if(still) this.springs.reset()
        this.springs.update(still?-1:t,jump?0:Math.min(dt,1/24))
        return
      }
      if (jump) {
        vrm.humanoid.update()
        vrm.scene.updateMatrixWorld(true)
        vrm.springBoneManager?.reset()
      }
      vrm.update(jump ? 0 : Math.min(dt,1/24))
    } finally {
      if (show) this.pose.restore()
      this.mount.matrixWorldAutoUpdate = true
      this.mount.matrixWorldNeedsUpdate = true
    }
  }

  dispose() {
    this.request++
    this.mount.removeFromParent()
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.vrm.scene)
    VRMUtils.deepDispose(this.vrm.scene)
  }
}

async function hbsScene(read:typeof fetchAsset) {
  const data = await read('/__eyecatch/hbs-v6.glb')
  return (await new GLTFLoader(manager).parseAsync(data,'')).scene
}

export async function loadPerformer(source: 'hbs' | 'vrm' | File,read=fetchAsset): Promise<StagePlayer> {
  if (source === 'hbs') return new HbsDisplay(await hbsScene(read))
  const file = source === 'vrm' ? undefined : source
  const bundle = file ? await localBundle(file,['vrm','glb','gltf','pmx','pmd']) : undefined
  if(bundle && !/\.vrm$/i.test(bundle.name)) return loadLocalModel(bundle,()=>hbsScene(read))
  const buffer = bundle?.data ?? await read('/__eyecatch/performer.vrm')
  validateAsset(buffer,'vrm')
  const library = await Promise.all(motions.map(async key=>
    readMotion(await fetchAsset('/motions/'+key+'.vrma'))))
  const model = await models.parseAsync(buffer,'')
  try {
    if (!model.userData.vrm) throw Error('无法读取 VRM 骨骼')
    return new Performer(model.userData.vrm,library,!!file,buffer)
  } catch (err) {
    VRMUtils.deepDispose(model.scene)
    throw err
  }
}
