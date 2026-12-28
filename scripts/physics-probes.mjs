// Compare existing caches on the same local dance, without running a solver.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Bone,Vector3,Quaternion} from 'three'
import {MMDLoader} from 'three-stdlib'
import {posePlayer} from '../src/scene/pose-bake.ts'
import {layers} from '../src/scene/motion-pack.ts'
import {decodePose,fingerprint,poseId,validCache} from '../src/scene/pose-cache.ts'
import {detectChains,natural,secondaryMotion} from '../src/scene/secondary-motion.ts'

const [model,motion,...folders]=process.argv.slice(2)
const read=file=>new Uint8Array(readFileSync(file)).buffer
const data=read(model)
const m=new MMDLoader()._getParser().parsePmx(data,true)
const key=[await fingerprint(data),await fingerprint(read(motion)),...layers.map(()=>'-')].join(':')
const file=(await poseId(key))+'.bin'
const bones=m.bones.map(b=>{const bone=new Bone();bone.name=b.name;return bone})
m.bones.forEach((b,i)=>{
  const p=b.parentIndex
  bones[i].position.fromArray(b.position)
  if(p>=0) {
    bones[p].add(bones[i])
    bones[i].position.sub(new Vector3().fromArray(m.bones[p].position))
  }
})
const table=detectChains(bones)
const legs=secondaryMotion(bones,table,natural).legCaps
const tips=['左Tail16','右Tail16'].map(s=>bones.findIndex(b=>b.name===s))
const head=bones.findIndex(b=>b.name==='頭')
const panels=bones.flatMap((b,i)=>/^スカート_[2-5]_/.test(b.name)?
  [[i,bones.findIndex(o=>o.name===b.name.slice(0,-1)+(Number(b.name.at(-1))+1)%10)]]:[])
const pos=bones.map(()=>new Vector3()),q=bones.map(()=>new Quaternion())
const seg=new Vector3(),point=new Vector3(),diff=new Vector3()
// Sample the skinned lower skirt at ~1 cm spacing. Capsule intersections
// are a repeatable proxy, not an exact cloth vs. skin mesh intersection.
const samples=new Map()
let startFace=0
for(const mat of m.materials) {
  if(mat.name==='Skirt') for(const face of m.faces.slice(startFace,startFace+mat.faceCount)) for(const i of face.indices) {
    const v=m.vertices[i]
    if(v.position[1]>11.55) continue
    const key=v.position.map(x=>Math.round(x*10)).join('/')
    if(samples.has(key)) continue
    samples.set(key,v.skinIndices.flatMap((bone,j)=>v.skinWeights[j]>0?[{bone,weight:v.skinWeights[j],
      offset:new Vector3().fromArray(v.position).sub(new Vector3().fromArray(m.bones[bone].position))}]:[]))
  }
  startFace+=mat.faceCount
}
const work=new Vector3()
if(samples.size===0||legs.length!==2||tips.includes(-1)||panels.length!==40) throw Error('Expected HBS V6')
for(const folder of folders) {
  const bytes=read(join(folder,file))
  const cache=decodePose(key,bytes)
  if(!validCache(cache,bones.length,cache.start.length-bones.length*7,cache.duration)) throw Error('Invalid cache')
  const play=posePlayer(cache,bones,[])
  const last=tips.map(()=>new Vector3()),first=tips.map(()=>new Vector3())
  const speed=[],offset=[]
  let penetration=0,maxDepth=0,hitFrames=0,twist=0,worstTime=0,maxTipStep=0
  let meshDepth=0,meshMax=0,meshFrames=0,worstMeshTime=0
  for(let n=0;n<=cache.steps;n++) {
    play(n*cache.duration/cache.steps,'auto')
    for(const i of table.order) {
      const p=table.parents[i]
      q[i].copy(bones[i].quaternion)
      pos[i].copy(bones[i].position)
      if(p>=0){pos[i].applyQuaternion(q[p]).add(pos[p]);q[i].premultiply(q[p])}
      if(table.kinds[i]==='hair') twist=Math.max(twist,2*Math.acos(Math.min(1,Math.abs(bones[i].quaternion.w))))
    }
    let hit=0
    for(const [i,neighbor] of panels) for(const leg of legs) for(const f of [0,.25,.5,.75]) {
      point.lerpVectors(pos[i],pos[neighbor],f)
      seg.subVectors(pos[leg.b],pos[leg.a])
      diff.subVectors(point,pos[leg.a])
      const u=Math.min(1,Math.max(0,diff.dot(seg)/seg.lengthSq()))
      const d=Math.max(0,leg.r*(1-.22*u)-diff.addScaledVector(seg,-u).length())
      hit+=d
      maxDepth=Math.max(maxDepth,d)
    }
    penetration+=hit
    if(hit>.0001) hitFrames++
    let meshHit=false
    for(const weights of samples.values()) {
      point.setScalar(0)
      for(const {bone,weight,offset} of weights) point.addScaledVector(work.copy(offset).applyQuaternion(q[bone]).add(pos[bone]),weight)
      for(const leg of legs) {
        seg.subVectors(pos[leg.b],pos[leg.a])
        diff.subVectors(point,pos[leg.a])
        const u=Math.min(1,Math.max(0,diff.dot(seg)/seg.lengthSq()))
        const d=leg.r*(1-.22*u)-diff.addScaledVector(seg,-u).length()
        if(d<=0) continue
        meshHit=true
        meshDepth+=d
        if(d>meshMax){meshMax=d;worstMeshTime=n*cache.duration/cache.steps}
      }
    }
    if(meshHit) meshFrames++
    for(const [j,tip] of tips.entries()) {
      if(n===0) first[j].copy(pos[tip])
      else {
        const d=last[j].distanceTo(pos[tip])
        if(d>maxTipStep) {worstTime=n*cache.duration/cache.steps;maxTipStep=d}
        speed.push(d)
      }
      last[j].copy(pos[tip])
      offset.push(point.subVectors(pos[tip],pos[head]).applyQuaternion(q[head].clone().invert()).x*(j?-1:1))
    }
  }
  const percentile=(values,f)=>values.sort((a,b)=>a-b)[Math.floor(values.length*f)]
  console.log({folder,bytes:bytes.byteLength,solver:cache.parameters.solver,rotations:cache.rotations.length,
    samples:samples.size,meshDepth,meshMax,meshFrames,worstMeshTime,
    penetration,maxDepth,hitFrames,worstTime,twist,tipStepP95:percentile(speed,.95),maxTipStep,
    xP05:percentile(offset,.05),xP95:percentile(offset,.95),seam:first.map((v,i)=>v.distanceTo(last[i]))})
}
