import {Bone,Quaternion,Vector3} from 'three'

export type Solver='light'|'bullet'
export type Dynamics={swing:number,damping:number,gravity:number,wind:number,collision:number,solver?:Solver}
export const natural:Dynamics={swing:60,damping:45,gravity:50,wind:0,collision:50}
export const modes=['off','eco','auto','quality'] as const
export type PhysicsMode=typeof modes[number]
export function settings(input?:Partial<Dynamics>):Dynamics {
  const p={...natural}
  for(const key of Object.keys(p) as (keyof Omit<Dynamics,'solver'>)[]) {
    const n=input?.[key]
    if(typeof n==='number' && Number.isFinite(n)) p[key]=Math.min(100,Math.max(0,n))
  }
  if(input?.solver==='light'||input?.solver==='bullet') p.solver=input.solver
  return p
}

const hair=/ツイン|テール|ポニテ|後髪|後ろ髪|髪|双马尾|雙馬尾|马尾|馬尾|(?:twin|pony)?tail|hair|bangs|前髪|刘海|鬢|もみあげ|ネクタイ|領帶|领带|^tie|袖|sleeve/i
const skirt=/スカート|裙|skirt/i
const ignore=/ik|dummy|補助|操作|制御|捩|調整|親$|全て|master|root|control|髪飾|hairpin|accessory/i
const short=/bangs|前髪|刘海|鬢|もみあげ|ネクタイ|領帶|领带|^tie|袖|sleeve/i
type Kind='hair'|'skirt'|'short'
const kindOf=(name:string):Kind|undefined=>ignore.test(name)?undefined:skirt.test(name)?'skirt':
  hair.test(name)?short.test(name)?'short':'hair':undefined
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s_\-.:]/g,'')
const unit=(v:Vector3)=>v.lengthSq()>1e-14?v.normalize():v.set(0,-1,0)

// Build a parent-first table once. All coordinates stay in model space, so
// camera movement, zoom, another display or a different stage never add force.
export function detectChains(bones:Bone[]) {
  const ids=new Map(bones.map((b,i)=>[b,i]))
  const parents=bones.map(b=>ids.get(b.parent as Bone)??-1)
  const children=bones.map(()=>[] as number[])
  const order:number[]=[]
  parents.forEach((p,i)=>{if(p>=0) children[p].push(i);else order.push(i)})
  for(let n=0;n<order.length;n++) for(const i of children[order[n]]) order.push(i)
  const kinds=bones.map(b=>kindOf(norm(b.name)))
  const depth=bones.map(()=>1),next=bones.map(()=>-1)
  for(let n=order.length-1;n>=0;n--) {
    const i=order[n],kind=kinds[i]
    if(!kind) continue
    for(const j of children[i]) {
      if(kinds[j]!==kind || bones[j].position.lengthSq()<1e-10) continue
      // Only bend a chain along its longest continuation. Branches inherit
      // that transform; never twist a shared root once for each child.
      if(kind==='hair' && bones[j].position.y>0.45*bones[j].position.length()) continue
      if(depth[j]+1>depth[i]) {depth[i]=depth[j]+1;next[i]=j}
    }
  }
  const links=order.filter(i=>next[i]>=0 && !(children[i].length>1 && depth[i]===2))
  return {parents,order,kinds,links,next}
}
export type ChainTable=ReturnType<typeof detectChains>
type Capsule={a:number,b:number,r:number,leg:boolean}
type Sphere={index:number,offset:Vector3,radius:number}
export function secondaryMotion(bones:Bone[],table:ChainTable,p:Dynamics,source?:Quaternion[],spheres:Sphere[]=[]) {
  const {parents,order,kinds,links,next}=table
  const labels=bones.map(b=>norm(b.name))
  const find=(...names:string[])=>{
    for(const name of names){const i=labels.indexOf(norm(name));if(i>=0)return i}
    return -1
  }
  const world=bones.map(()=>new Vector3()),rotation=bones.map(()=>new Quaternion())
  const posed=bones.map(()=>new Vector3()),base=bones.map(()=>new Quaternion())
  const output=bones.map(()=>new Quaternion())
  const local=bones.map(()=>new Quaternion())
  function forward(i:number,positions:Vector3[],orientations:Quaternion[]) {
    const parent=parents[i],bone=bones[i]
    const v=positions[i].copy(bone.position),q=orientations[i].copy(source?.[i]??bone.quaternion).normalize()
    if(parent<0) return
    v.applyQuaternion(orientations[parent]).add(positions[parent])
    q.premultiply(orientations[parent])
  }
  for(const i of order) forward(i,posed,base)
  const head=find('頭','head','头'),neck=find('首','neck','脖子'),hips=find('下半身','hips','pelvis','骨盆')
  const scale=head>=0 && hips>=0?Math.max(.001,posed[head].distanceTo(posed[hips])/4.85):
    Math.max(.001,(Math.max(...posed.map(v=>v.y))-Math.min(...posed.map(v=>v.y)))/20)
  const capsules:Capsule[]=[]
  function add(a:number,b:number,r:number,leg=false){
    if(a>=0 && b>=0) capsules.push({a,b,r:r*scale,leg})
  }
  for(const [jp,en,s] of [['左','left','l'],['右','right','r']]) {
    const thigh=find(jp+'足D',jp+'足',jp+'大腿',en+'upperleg',en+'thigh',s+'thigh','thigh'+s)
    const knee=find(jp+'ひざD',jp+'ひざ',jp+'膝',en+'lowerleg',en+'knee',s+'knee','calf'+s)
    const length=thigh>=0 && knee>=0?posed[thigh].distanceTo(posed[knee]):0
    if(length>0) add(thigh,knee,Math.min(1.05,length/scale*.178),true)
    const elbow=find(jp+'ひじ',jp+'肘',en+'lowerarm',en+'elbow')
    add(find(jp+'腕',en+'upperarm'),elbow,.5)
    add(elbow,find(jp+'手首',en+'hand'),.39)
  }
  add(hips,neck,1.04)
  add(neck,head,.57)
  add(head,head,1.12)
  const legCaps=capsules.filter(c=>c.leg)
  const previous=bones.map(()=>new Vector3()),velocity=bones.map(()=>new Vector3())
  const active=new Set(links)
  const rows=new Map<number,number[]>()
  const level=bones.map(()=>0)
  for(const i of links) {
    const parent=parents[i]
    if(active.has(parent)) level[i]=level[parent]+1
    if(kinds[i]!=='skirt') continue
    const row=rows.get(level[i])??[]
    row.push(i);rows.set(level[i],row)
  }
  // Couple only adjacent panels in the same skirt, never unrelated bones.
  const across=new Map<number,[number,number]>()
  if(hips>=0) for(const row of rows.values()) {
    if(row.length<4) continue
    const angle=(i:number)=>Math.atan2(posed[i].x-posed[hips].x,posed[i].z-posed[hips].z)
    row.sort((a,b)=>angle(a)-angle(b))
    row.forEach((i,n)=>across.set(i,[row[(n+row.length-1)%row.length],row[(n+1)%row.length]]))
  }
  const temp=new Vector3(),delta=new Vector3(),segment=new Vector3(),closest=new Vector3()
  const goal=new Vector3(),dir=new Vector3(),original=new Vector3(),radial=new Vector3()
  const correction=new Quaternion(),inverse=new Quaternion()
  const targets=bones.map(()=>new Vector3()),offsets=bones.map(()=>new Vector3())
  let initial=true
  function collide(point:Vector3,cloth:boolean,small:boolean) {
    if(p.collision===0) return
    if(!cloth && !small) for(const s of spheres) {
      closest.copy(s.offset).applyQuaternion(base[s.index]).add(posed[s.index])
      delta.subVectors(point,closest)
      if(delta.lengthSq()<s.radius*s.radius) point.copy(closest).addScaledVector(unit(delta),s.radius)
    }
    for(const c of cloth?legCaps:capsules) {
      const a=posed[c.a],b=posed[c.b]
      segment.subVectors(b,a)
      const t=Math.max(0,Math.min(1,delta.subVectors(point,a).dot(segment)/(segment.lengthSq()||1)))
      closest.copy(a).addScaledVector(segment,t)
      delta.subVectors(point,closest)
      const padding=(cloth ? .105 : small ? .06 : .29)*scale*(p.collision/50)
      const radius=(c.leg?c.r*(.94-.22*t):c.r)+padding
      const d2=delta.lengthSq()
      if(d2>=radius*radius) continue
      if(cloth && hips>=0) {
        // Reject an inward correction when a fast knee overtakes a skirt panel.
        radial.subVectors(point,posed[hips]).applyQuaternion(inverse.copy(base[hips]).invert())
        radial.y=0
        radial.applyQuaternion(base[hips]).normalize()
        if(delta.dot(radial)<0) delta.addScaledVector(radial,-delta.dot(radial)+.08*scale)
      }
      point.copy(closest).addScaledVector(unit(delta),radius)
    }
  }
  const midpoint=new Vector3(),shift=new Vector3()
  function protectPanels() {
    if(!p.collision || !legCaps.length) return
    // A knee can pass through the *middle* of a wide strip without either
    // boundary bone touching it. Project interior samples as well. Distribute
    // each correction into both hem chains and their upstream hinges.
    for(const [i,[,j]] of across) {
      const a=targets[i],b=targets[j]
      for(let k=1;k<=3;k++) {
        const f=k*.25
        midpoint.copy(a).lerp(b,f)
        shift.copy(midpoint)
        collide(midpoint,true,false)
        shift.subVectors(midpoint,shift)
        if(shift.lengthSq()<1e-12) continue
        for(const index of [i,j]) {
          const weight=(index===i?1-f:f)/((1-f)**2+f*f)
          targets[index].addScaledVector(shift,weight)
          let factor=.68*weight
          for(let up=parents[index];across.has(up);up=parents[up]) {
            targets[up].addScaledVector(shift,factor)
            factor*=.57
          }
        }
      }
    }
  }
  function step(time:number,dt:number) {
    for(const i of order) forward(i,posed,base)
    const h=Math.min(2,dt*60)
    for(const i of links) {
      const j=next[i],type=kinds[i],cloth=type==='skirt'
      const inertia=(type==='short'?.24:cloth?.36:.85)*p.swing/100
      const retention=Math.pow(.94-p.damping*.003,h)
      const v=velocity[i]
      const predicted=targets[i].copy(posed[j])
      if(!initial) {
        temp.copy(previous[i]).addScaledVector(v,retention*h)
        const weight=Math.min(.92,inertia*(cloth?1.2:1.45))
        predicted.lerp(temp,Math.pow(weight,h))
        predicted.y-=scale*.023*(p.gravity/50)*inertia*h*h
        predicted.x+=scale*.035*inertia*p.wind/100*Math.sin(time*3.1-.19*level[i])*h*h
      }
      offsets[i].subVectors(predicted,posed[j])
    }
    protectPanels()
    for(const i of order) {
      forward(i,world,rotation)
      if(!active.has(i)) continue
      const j=next[i],cloth=kinds[i]==='skirt',small=kinds[i]==='short'
      const length=bones[j].position.length()
      original.copy(bones[j].position).applyQuaternion(rotation[i]).normalize()
      goal.copy(targets[i])
      const neighbors=across.get(i)
      if(neighbors) {
        const [a,b]=neighbors
        goal.addScaledVector(offsets[i],-.3).addScaledVector(offsets[a],.15).addScaledVector(offsets[b],.15)
      }
      // Length projection plus body capsules. Limit joint bending, especially
      // at a fork where one applied angle controls multiple downstream locks.
      const maxAngle=cloth?(level[i]===0?1.17:.63):small?.19:level[i]===0?.37:.285
      const minDot=Math.cos(maxAngle)
      for(let pass=0;pass<(cloth?3:2);pass++) {
        collide(goal,cloth,small)
        unit(dir.subVectors(goal,world[i]))
        const dot=dir.dot(original)
        if(dot<minDot) {
          dir.addScaledVector(original,-dot)
          if(dir.lengthSq()<1e-10) dir.copy(original)
          else dir.normalize().multiplyScalar(Math.sin(maxAngle)).addScaledVector(original,minDot)
        }
        goal.copy(world[i]).addScaledVector(dir,length)
      }
      correction.setFromUnitVectors(original,dir)
      rotation[i].premultiply(correction).normalize()
      const parent=parents[i]
      local[i].copy(rotation[i])
      if(parent>=0) local[i].premultiply(inverse.copy(rotation[parent]).invert())
      output[i].copy(local[i]).normalize()
      if(!initial) velocity[i].subVectors(goal,previous[i]).multiplyScalar(1/h).clampLength(0,scale*.6)
      previous[i].copy(goal)
    }
    initial=false
    return output
  }
  return {step,links,legCaps,world,posed}
}
