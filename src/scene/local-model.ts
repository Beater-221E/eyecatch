import {
  AnimationClip, AnimationMixer, Bone, Box3, Camera, Group, Light, LoadingManager, Mesh, Vector3, type Object3D
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMUtils } from '@pixiv/three-vrm'
import { assetBuffer, assetPath, type Bundle } from './assets.ts'
import { motionPack, type MotionLayers } from './motion-pack.ts'
import { createCelLook } from './cel.ts'
import { createMmdLook } from './mmd-cel.ts'

import type {Dynamics,PhysicsMode} from './secondary-motion.ts'
import type {PhysicsInfo} from './pose-cache.ts'

export interface MmdRig {
  prepare?(mode:PhysicsMode,rebuild:Dynamics|undefined,report:(info:PhysicsInfo)=>void):Promise<void>
  bind(data:ArrayBuffer,extra?:MotionLayers):AnimationClip
  /** Negative time restores the standing pose without dropping the clip. */
  sample(seconds:number):void
  clear():void
  dispose():void
}

export function playable(clip:AnimationClip) {
  return Number.isFinite(clip.duration) && clip.duration>0 && clip.tracks.length>0 && clip.validate() &&
    clip.tracks.every(track=>track.times.every(Number.isFinite) && track.values.every(Number.isFinite))
}

type FaceBones=Partial<Record<'leftEye'|'rightEye'|'head',Object3D|null>>
type Foot={ankle:Bone,toe?:Object3D,restHeight:number}

// Sample once before animation and before the asset is parented to the stage.
// A motion that turns the head or moves the root must not move the camera pivot.
export function restFocus(bounds:Box3,{leftEye,rightEye,head}:FaceBones={}):Vector3 {
  const point=new Vector3()
  if(leftEye && rightEye) {
    leftEye.getWorldPosition(point).lerp(rightEye.getWorldPosition(new Vector3()),.5)
    if(point.toArray().every(Number.isFinite)) return point
  }
  if(head && head.getWorldPosition(point).toArray().every(Number.isFinite)) return point
  return bounds.getCenter(point).setY(bounds.min.y+.90*(bounds.max.y-bounds.min.y))
}

export class LocalModel {
  readonly source='file'
  readonly mount=new Group()
  readonly focus:Vector3
  readonly feet?:[Foot,Foot]
  readonly choices:string[]
  readonly format:'vmd'|undefined
  readonly author=''
  readonly name:string
  readonly version:string
  cel?:ReturnType<typeof createCelLook>
  palette?:Group
  private height:number
  private root:Object3D
  private clips:AnimationClip[]
  private mixer?:AnimationMixer
  private rig?:MmdRig
  private active=-1
  private request=0
  private last=-1

  constructor(name:string,root:Object3D,clips:AnimationClip[],rig?:MmdRig) {
    this.name=name.split(/[/\\]/).pop()!.replace(/\.[^.]+$/,'')
    this.version=name.split('.').pop()!.toUpperCase()
    this.rig=rig
    this.format=rig?'vmd':undefined
    this.root=root
    const extras:Object3D[]=[]
    const face:FaceBones={}
    root.traverse(node=>{
      if(node instanceof Light || node instanceof Camera) extras.push(node)
      if(node instanceof Mesh) node.frustumCulled=false
      if(node instanceof Bone) {
        // Strict joint names exclude eye targets, eyelids and head end sites.
        const name=node.name.toLowerCase().replace(/[\s_.:|-]/g,'')
          .replace(/^(?:mixamorig\d*|bip\d*|jbip|jadj|ccbase)/,'')
        if(/^(?:左[目眼]|l(?:eft|face)?eye|eyel(?:eft)?)$/.test(name)) face.leftEye=node
        if(/^(?:右[目眼]|r(?:ight|face)?eye|eyer(?:ight)?)$/.test(name)) face.rightEye=node
        if(/^(?:頭|头部?|c?head)$/.test(name)) face.head=node
      }
    })
    extras.forEach(node=>node.removeFromParent())
    root.updateMatrixWorld(true)
    const bounds=new Box3().setFromObject(root)
    this.height=bounds.max.y-bounds.min.y
    if(!Number.isFinite(this.height) || this.height<1e-6) throw Error('模型没有可见的几何体')
    if(rig) {
      const foot=(side:string)=>{
        const ankle=root.getObjectByName(side+'足首')
        if(!(ankle instanceof Bone)) return
        const restHeight=(ankle.getWorldPosition(new Vector3()).y-bounds.min.y)*216/this.height
        return {ankle,restHeight,toe:root.getObjectByName(side+'つま先')}
      }
      const left=foot('左'),right=foot('右')
      if(left && right) this.feet=[left,right]
    }
    const pivot=new Group()
    pivot.position.set(-(bounds.max.x+bounds.min.x)/2,-bounds.min.y,-(bounds.max.z+bounds.min.z)/2)
    this.focus=restFocus(bounds,face).add(pivot.position)
    pivot.add(root)
    this.mount.add(pivot)
    this.clips=clips.filter(playable)
    this.choices=this.clips.map((clip,i)=>clip.name || '片段 '+(i+1))
    if(this.clips.length) this.mixer=new AnimationMixer(root)
  }
  preparePhysics(mode:PhysicsMode,rebuild:Dynamics|undefined,report:(info:PhysicsInfo)=>void) {
    return this.rig?.prepare?.(mode,rebuild,report)
  }
  duration(i:number) { return this.clips[i]?.duration??0 }
  async loadMotion(file:File) {
    if(!this.rig) throw Error('此模型仅支持内嵌动作')
    const request=++this.request
    const {name,data,extra}=await motionPack(file,'vmd')
    if(request!==this.request) throw new DOMException('已切换动作','AbortError')
    const clip=this.rig.bind(data,extra)
    this.clips=[clip]
    this.choices[0]=name.split(/[/\\]/).pop()!
  }
  clearMotion() {
    if(!this.rig) return
    this.request++
    this.rig.clear()
    this.active=-1
    this.clips.length=this.choices.length=0
  }
  update(t:number,i:number,size:number) {
    this.mount.scale.setScalar(216*size/this.height)
    this.mount.position.y=-104
    if(i<0) {
      if(this.active!==-1) {
        this.mixer?.stopAllAction()
        this.rig?.sample(-1)
        this.active=-1
      }
      return
    }
    const clip=this.clips[i]
    if(!clip) return
    if(this.rig) {
      // The transport rounds durations to milliseconds. Sample the actual
      // final VMD key at that endpoint, including when it rounds down.
      const end=Math.round(clip.duration*1000)/1000
      this.rig.sample(t>=end?clip.duration:Math.max(t,0))
      this.active=i
      return
    }
    const seconds=Math.min(t,Math.max(0,clip.duration-.00001))
    if(this.mixer) {
      if(i!==this.active) {
        this.mixer.stopAllAction()
        this.mixer.clipAction(clip).reset().play()
        this.active=i
      } else if(this.last===seconds) {
        return
      }
      this.last=seconds
      this.mixer.setTime(seconds)
    }
  }
  dispose() {
    this.request++
    this.mount.removeFromParent()
    this.mixer?.stopAllAction()
    this.mixer?.uncacheRoot(this.root)
    this.rig?.dispose()
    this.cel?.dispose()
    if(this.palette) VRMUtils.deepDispose(this.palette)
    VRMUtils.deepDispose(this.mount)
  }
}

export function localManager({name,files}:Bundle) {
  const directory=name.replaceAll('\\','/').split('/').slice(0,-1).join('/')
  const urls=new Map<string,string>()
  let missing=false
  // Resolve every external reference inside this ZIP. Never fetch a URI embedded in an asset.
  const manager=new LoadingManager().setURLModifier(url=>{
    if(/^(blob:|data:)/i.test(url)) return url
    let path=url
    try {path=decodeURIComponent(url)} catch { /* literal % in a file name */ }
    const key=assetPath(directory+'/'+path)
    const file=files.get(key)
    if(!file || /^(?:[a-z]+:|\/\/)/i.test(path)) {
      missing=true
      throw Error('缺少资源，请将模型与贴图和数据文件按原目录打包成 ZIP')
    }
    if(!urls.has(key)) urls.set(key,URL.createObjectURL(new Blob([assetBuffer(file)])))
    return urls.get(key)!
  })
  return {manager,get missing(){return missing},dispose:()=>urls.forEach(url=>URL.revokeObjectURL(url))}
}

export async function loadLocalModel(bundle:Bundle,palette:()=>Promise<Group>) {
  const {name,data}=bundle
  const resources=localManager(bundle)
  const {manager}=resources
  let root:Object3D|undefined
  try {
    if(/\.(pmx|pmd)$/i.test(name)) {
      const {loadMmd}=await import('./mmd.ts')
      const {mesh,rig}=await loadMmd(data,name,manager)
      root=mesh
      const model=new LocalModel(name,mesh,[],rig)
      if(mesh.geometry.getAttribute('position').count===124315 && mesh.geometry.index?.count===221123*3 &&
        mesh.material.length===35 && mesh.material.some(m=>m.name==='HairBangs')) {
        // The owner's V6 conversion has the matching UVs, normal and lighting maps.
        // Standalone installations can still display the model using its PMX materials.
        let source:Group|undefined
        try {
          source=await palette()
          model.cel=createCelLook(source,mesh)
          model.palette=source
        } catch {
          if(source) VRMUtils.deepDispose(source)
        }
      }
      model.cel??=createMmdLook(mesh)
      return model
    }
    const gltf=await new GLTFLoader(manager).parseAsync(data,'')
    root=gltf.scene
    if(resources.missing || !root) throw Error()
    return new LocalModel(name,root,gltf.animations)
  } catch(error) {
    if(root) VRMUtils.deepDispose(root)
    if(resources.missing) throw Error('缺少资源，请将模型与贴图和数据文件按原目录打包成 ZIP')
    if(error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) throw error
    throw Error('无法读取模型，请检查文件版本和贴图')
  } finally {
    resources.dispose()
  }
}
