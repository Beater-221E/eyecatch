import type {ChainTable} from './secondary-motion.ts'

// MMDLoader has already changed handedness and converted PMX body centres
// to bone offsets. PMD offsets arrive in that form directly.
type Body={
  boneIndex:number,type:number,shapeType:number,width:number,height:number,depth:number
  groupIndex:number,groupTarget:number,position:number[],rotation:number[]
  weight:number,positionDamping:number,rotationDamping:number,friction:number,restitution:number
}
type Joint={
  rigidBodyIndex1:number,rigidBodyIndex2:number,position:number[],rotation:number[]
  translationLimitation1:number[],translationLimitation2:number[]
  rotationLimitation1:number[],rotationLimitation2:number[]
  springPosition:number[],springRotation:number[]
}
export type MmdPhysics={rigidBodies:Body[],constraints:Joint[]}
export type BulletRig=NonNullable<ReturnType<typeof planRig>>
const triple=(v:number[])=>v?.length===3 && v.every(x=>Number.isFinite(x)&&Math.abs(x)<1e6)

// Keep arbitrary bone names. A connection to an animated body is a better
// signal than a naming convention. Never let an unanchored chain fall away.
export function planRig(data:MmdPhysics,table:ChainTable,authored:Set<number>) {
  const {rigidBodies:bodies,constraints}=data
  if(!bodies?.length || !constraints?.length || bodies.length>512 || constraints.length>1024) return
  const fixed=new Set<number>(),connected=new Set<number>()
  const edges=bodies.map(()=>[] as number[])
  for(const [i,b] of bodies.entries()) {
    if(!Number.isInteger(b.boneIndex) || b.boneIndex< -1 || b.boneIndex>=table.parents.length ||
      ![0,1,2].includes(b.shapeType) || ![0,1,2].includes(b.type) || !triple(b.position) || !triple(b.rotation) ||
      !triple([b.width,b.height,b.depth]) || !triple([b.positionDamping,b.rotationDamping,b.weight]) ||
      !triple([b.friction,b.restitution,b.groupIndex]) || b.groupIndex<0 || b.groupIndex>15 ||
      b.width<=0 || (b.shapeType===1 && (b.height<=0 || b.depth<=0)) || (b.shapeType===2 && b.height<0)) return
    if(!b.type || b.boneIndex<0 || authored.has(b.boneIndex)) fixed.add(i)
  }
  const joints=constraints.filter(j=>{
    const a=j.rigidBodyIndex1,b=j.rigidBodyIndex2
    if(a===b || !edges[a] || !edges[b] || ![j.position,j.rotation,j.translationLimitation1,
      j.translationLimitation2,j.rotationLimitation1,j.rotationLimitation2,j.springPosition,j.springRotation].every(triple)) return false
    edges[a].push(b)
    edges[b].push(a)
    return true
  })
  for(const i of fixed) connected.add(i)
  for(const i of connected) for(const j of edges[i]) connected.add(j)
  const drivers=new Map<number,number>()
  for(const i of connected) if(!fixed.has(i)) {
    const bone=bodies[i].boneIndex
    if(!drivers.has(bone)) drivers.set(bone,i)
  }
  if(!drivers.size) return
  const active=joints.filter(j=>connected.has(j.rigidBodyIndex1) &&
    !(fixed.has(j.rigidBodyIndex1) && fixed.has(j.rigidBodyIndex2)))
  // Some exports lock every rotation in an entire tail / skirt. Restrict
  // corrective limits to those chains, leaving deliberate rigid links alone.
  const flexible=new Set<number>()
  const visited=new Set<number>()
  for(const id of drivers.values()) {
    if(visited.has(id)) continue
    const kind=table.kinds[bodies[id].boneIndex]
    if(kind!=='hair' && kind!=='skirt') continue
    const chain=new Set([id])
    for(const i of chain) {
      visited.add(i)
      for(const k of edges[i]) if(!fixed.has(k) && table.kinds[bodies[k].boneIndex]===kind) chain.add(k)
    }
    if(chain.size>=3 && active.every(j=>!(chain.has(j.rigidBodyIndex1)||chain.has(j.rigidBodyIndex2)) ||
      [...j.rotationLimitation1,...j.rotationLimitation2].every(x=>Math.abs(x)<1e-6))) {
      for(const i of chain) flexible.add(i)
    }
  }
  return {bodies,active,connected,fixed,drivers,flexible}
}
