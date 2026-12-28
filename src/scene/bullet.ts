import {Euler,Quaternion,Vector3,type Bone} from 'three'
import {secondaryMotion,type ChainTable,type Dynamics} from './secondary-motion.ts'
import type {BulletRig} from './bullet-rig.ts'

// The pinned Ammo glue has no TS declarations. Keep the untyped WebIDL
// boundary confined to the bake module, which is lazy-loaded on cache misses.
type Ammo=Record<string,new (...args:any[])=>any> & {destroy(object:object):void}
async function loadAmmo():Promise<Ammo> {
  if(typeof window==='undefined') {
    const path='../../scripts/ammo.mjs'
    return (await import(/* @vite-ignore */path)).nodeAmmo()
  }
  const path='/assets/ammo-184.js'
  const [factory,response]=await Promise.all([import(/* @vite-ignore */path),fetch('/assets/ammo-184.wasm')])
  if(!response.ok) throw Error('未找到本地 Bullet 模块')
  return factory.default.call({},{wasmBinary:new Uint8Array(await response.arrayBuffer())})
}

const clamp=(x:number,a:number,b:number)=>Math.min(b,Math.max(a,x))
const rotation=(v:number[])=>new Quaternion().setFromEuler(new Euler(v[0],v[1],v[2]))
const vec=(v:number[])=>new Vector3().fromArray(v)

export async function bulletMotion(bones:Bone[],table:ChainTable,plan:BulletRig,p:Dynamics) {
  const A=await loadAmmo()
  const objects:object[]=[]
  const own=<T extends object>(item:T)=>{objects.push(item);return item}
  // One independent heap per bake. No globals, display transforms, or
  // physics callbacks are retained by the cached player.
  const config=own(new A.btDefaultCollisionConfiguration())
  const dispatcher=own(new A.btCollisionDispatcher(config))
  const world=own(new A.btDiscreteDynamicsWorld(dispatcher,own(new A.btDbvtBroadphase()),
    own(new A.btSequentialImpulseConstraintSolver()),config))
  const bodies=new Map<number,ReturnType<typeof makeBody>>()
  const constraints:object[]=[]
  function dispose() {
    for(const joint of constraints) world.removeConstraint(joint)
    for(const b of bodies.values()) world.removeRigidBody(b.body)
    for(let i=objects.length-1;i>=0;i--) A.destroy(objects[i])
    objects.length=constraints.length=0
    bodies.clear()
  }
  const v=own(new A.btVector3(0,0,0)),q=own(new A.btQuaternion(0,0,0,1))
  const form=()=>own(new A.btTransform())
  const tr=form(),frameA=form(),frameB=form()
  function vector(x:number,y:number,z:number) {
    v.setValue(x,y,z)
    return v
  }
  function transform(t:typeof tr,pos:Vector3,rot:Quaternion) {
    t.setIdentity()
    t.setOrigin(vector(pos.x,pos.y,pos.z))
    q.setValue(rot.x,rot.y,rot.z,rot.w)
    t.setRotation(q)
    return t
  }
  const {parents,order,kinds}=table
  const {fixed,drivers,connected,active,flexible}=plan
  const positions=bones.map(b=>b.position.clone()),rotations=bones.map(()=>new Quaternion())
  const local=bones.map(()=>new Quaternion())
  for(const i of order) if(parents[i]>=0) positions[i].add(positions[parents[i]])
  const height=Math.max(...positions.map(v=>v.y))-Math.min(...positions.map(v=>v.y))
  const scale=clamp(height/20,.05,20)
  const deltaDamping=(p.damping-45)*.005
  const strength=clamp(1+(60-p.swing)*.014,.4,2)
  const tmp=new Vector3(),inv=new Quaternion()
  function makeBody(id:number) {
    const b=plan.bodies[id],index=b.boneIndex,anchor=fixed.has(id),soft=flexible.has(id)
    const offset=vec(b.position),basis=rotation(b.rotation)
    const bind=offset.clone()
    if(index>=0) bind.add(positions[index])
    const pad=anchor && p.collision ? scale*.0015*(p.collision-50) : 0
    const width=Math.max(b.width*.8,b.width+pad)
    const shape=own(b.shapeType===0?new A.btSphereShape(width):b.shapeType===2?
      new A.btCapsuleShape(width,b.height):new A.btBoxShape(vector(width,b.height,b.depth)))
    // Avoid extreme mass ratios and 100% damping in fully locked exports.
    const mass=anchor?0:soft?clamp(b.weight,.1,5000)**.15:clamp(b.weight,.001,1e4)
    const state=own(new A.btDefaultMotionState(transform(tr,bind,basis)))
    const inertia=vector(0,0,0)
    if(mass) shape.calculateLocalInertia(mass,inertia)
    const info=own(new A.btRigidBodyConstructionInfo(mass,state,shape,inertia))
    info.set_m_friction(clamp(b.friction,0,1))
    info.set_m_restitution(clamp(b.restitution,0,1))
    const body=own(new A.btRigidBody(info))
    if(anchor) body.setCollisionFlags(body.getCollisionFlags()|2)
    body.setActivationState(4)
    const damp=(n:number)=>clamp((soft ? .42+.44*n : n)+deltaDamping,0,.9999)
    body.setDamping(damp(b.positionDamping),damp(b.rotationDamping))
    world.addRigidBody(body,1<<b.groupIndex,p.collision?b.groupTarget:0)
    return {body,index,state,offset,basis,bind,inverse:basis.clone().invert(),anchor,mass,
      position:bind.clone(),last:bind.clone(),rotation:basis.clone(),previous:basis.clone()}
  }
  function jointFrame(t:typeof tr,b:ReturnType<typeof makeBody>,pos:Vector3,rot:Quaternion) {
    return transform(t,tmp.subVectors(pos,b.bind).applyQuaternion(b.inverse),inv.multiplyQuaternions(b.inverse,rot))
  }
  try {
    world.getSolverInfo().set_m_numIterations(16)
    world.setGravity(vector(0,-98*scale*p.gravity/50,0))
    for(const id of connected) bodies.set(id,makeBody(id))
    for(const j of active) {
      const i=j.rigidBodyIndex1,k=j.rigidBodyIndex2
      const a=bodies.get(i)!,b=bodies.get(k)!
      const pos=vec(j.position),rot=rotation(j.rotation)
      const c=own(new A.btGeneric6DofSpringConstraint(a.body,b.body,
        jointFrame(frameA,a,pos,rot),jointFrame(frameB,b,pos,rot),true))
      const soft=flexible.has(k)||flexible.has(i)
      const skirt=kinds[b.anchor?a.index:b.index]==='skirt'
      const side=soft && skirt && !a.anchor && !b.anchor && parents[b.index]!==a.index && parents[a.index]!==b.index
      const root=a.anchor || b.anchor
      const bend=skirt?(root ? .95 : .33):(root ? .39 : .24)
      const slack=scale*.095
      const limit=(n:number[])=>vector(n[0],n[1],n[2])
      c.setLinearLowerLimit(side?vector(-slack,-slack,-slack):limit(j.translationLimitation1))
      c.setLinearUpperLimit(side?vector(slack,slack,slack):limit(j.translationLimitation2))
      c.setAngularLowerLimit(soft?vector(-bend,-bend*.55,-bend):limit(j.rotationLimitation1))
      c.setAngularUpperLimit(soft?vector(bend,bend*.55,bend):limit(j.rotationLimitation2))
      for(let axis=0;axis<6;axis++) {
        const spring=axis<3?j.springPosition[axis]:soft?(skirt?(side?4:24):root?95:38):j.springRotation[axis-3]
        if(spring>0) {
          c.enableSpring(axis,true)
          c.setStiffness(axis,Math.min(1e5,spring)*(axis<3?1:strength))
        }
        c.setParam(A.BT_CONSTRAINT_STOP_ERP,.38,axis)
      }
      world.addConstraint(c,true)
      constraints.push(c)
    }
  } catch(e) {dispose();throw e}

  // Partial rigs sometimes define joints for the skirt but omit the hair
  // entirely. Fill only unbound links, never a body or an animated anchor.
  const bound=new Set(plan.bodies.map(b=>b.boneIndex))
  const gaps=table.links.filter(i=>!bound.has(i) && !bound.has(table.next[i]))
  const extra=gaps.length?secondaryMotion(bones,{...table,links:gaps},p):undefined
  const links=[...drivers.keys(),...gaps]
  const drive=[...bodies.values()].filter(b=>b.anchor && b.index>=0)
  const guided=[...flexible].map(i=>bodies.get(i)!).filter(b=>kinds[b.index]==='hair')
  const moving=[...drive,...guided]
  const tangent=new Vector3(),aim=new Vector3(),swing=new Quaternion()
  const interpolated=new Vector3(),orientation=new Quaternion()
  // Reapply compatible skirt envelope spheres after blending the simulated
  // tangents. Also project the space between strips away from moving thighs.
  const spheres=plan.bodies.flatMap(b=>!b.type && b.shapeType===0 && b.boneIndex>=0 && b.width>1.5*scale &&
    guided.some(g=>{
      const hair=plan.bodies[drivers.get(g.index)!]
      return (hair.groupTarget & (1<<b.groupIndex)) && (b.groupTarget & (1<<hair.groupIndex))
    })?[{index:b.boneIndex,offset:vec(b.position),radius:b.width+scale*.7*p.collision/50}]:[])
  const protectedLinks=table.links.filter(i=>drivers.has(i)&&(kinds[i]==='skirt'||
    (kinds[i]==='hair'&&flexible.has(drivers.get(i)!))))
  const guard=protectedLinks.length && p.collision?secondaryMotion(bones,{...table,links:protectedLinks},{...p,swing:0},local,spheres):undefined
  let first=true
  function step(time:number,dt:number) {
    for(const i of order) {
      const parent=parents[i]
      const pos=positions[i].copy(bones[i].position)
      const rot=rotations[i].copy(bones[i].quaternion).normalize()
      if(parent<0) continue
      pos.applyQuaternion(rotations[parent]).add(positions[parent])
      rot.premultiply(rotations[parent])
    }
    for(const b of first?bodies.values():moving) {
      if(b.index<0) continue
      b.last.copy(b.position)
      b.previous.copy(b.rotation)
      b.position.copy(b.offset).applyQuaternion(rotations[b.index]).add(positions[b.index])
      b.rotation.multiplyQuaternions(rotations[b.index],b.basis)
      if(first) {
        b.last.copy(b.position)
        b.previous.copy(b.rotation)
        transform(tr,b.position,b.rotation)
        b.body.setCenterOfMassTransform(tr)
        b.state.setWorldTransform(tr)
      }
    }
    first=false
    // Interpolate animated collision bodies as well. Stepping the solver
    // twice against a teleported thigh would give it an artificial impulse.
    const steps=clamp(Math.round(dt*120),2,4)
    for(let j=1;j<=steps;j++) {
      for(const b of drive) {
        interpolated.lerpVectors(b.last,b.position,j/steps)
        orientation.slerpQuaternions(b.previous,b.rotation,j/steps)
        b.state.setWorldTransform(transform(tr,interpolated,orientation))
      }
      // A soft tether keeps long, formerly locked tails from wrapping
      // around the waist on fast spins. Forces act on the solved bodies.
      for(const b of guided) {
        const pos=b.body.getCenterOfMassTransform().getOrigin(),velocity=b.body.getLinearVelocity()
        const target=interpolated.lerpVectors(b.last,b.position,j/steps)
        tmp.set(pos.x(),pos.y(),pos.z()).sub(target).multiplyScalar(-44*strength)
        const drag=4.6+p.damping*.02
        tmp.x-=velocity.x()*drag
        tmp.y-=velocity.y()*drag
        tmp.z-=velocity.z()*drag
        tmp.clampLength(0,scale*500).multiplyScalar(b.mass)
        b.body.applyCentralForce(vector(tmp.x,tmp.y,tmp.z))
      }
      if(p.wind) world.setGravity(vector(scale*.32*p.wind*Math.sin(2.6*time),-98*scale*p.gravity/50,0))
      world.stepSimulation(dt/steps,0)
    }
    // Store rotations relative to the solved parent. Preserve bone lengths
    // even when contact impulses stretch a rigid-body constraint slightly.
    for(const i of order) {
      const id=drivers.get(i),parent=parents[i],out=local[i].copy(bones[i].quaternion)
      if(id!==undefined) {
        const b=bodies.get(id)!
        const r=b.body.getCenterOfMassTransform().getRotation()
        if(!Number.isFinite(r.x()+r.y()+r.z()+r.w())) throw Error('Bullet 解算异常 · '+bones[i].name+' · '+time.toFixed(3)+' 秒')
        orientation.set(r.x(),r.y(),r.z(),r.w()).normalize().multiply(b.inverse)
        if(kinds[i]==='hair' && flexible.has(id)) {
          // Retain the lock's authored twist. Following a simulated tangent
          // avoids a 180° roll when a long strand catches on a sleeve.
          const child=table.next[i]
          tangent.copy(child>=0?bones[child].position:b.offset).normalize()
          aim.copy(tangent).applyQuaternion(orientation)
          tangent.applyQuaternion(rotations[i])
          // Stay short of the zero vector for opposing directions.
          aim.lerpVectors(tangent,aim,Math.min(.49,p.swing*.0076))
          swing.setFromUnitVectors(tangent,aim.normalize())
          orientation.multiplyQuaternions(swing,rotations[i])
          if(parent>=0) orientation.premultiply(inv.copy(rotations[parent]).invert())
          out.rotateTowards(orientation,.32).normalize()
        } else {
          if(parent>=0) orientation.premultiply(inv.copy(rotations[parent]).invert())
          const amount=flexible.has(id) && kinds[i]==='skirt'?p.swing/78:p.swing/60
          out.slerp(orientation,Math.min(1,amount)).normalize()
        }
      }
      rotations[i].copy(out)
      if(parent>=0) rotations[i].premultiply(rotations[parent])
    }
    if(guard) {
      const safe=guard.step(time,dt)
      for(const i of protectedLinks) local[i].copy(safe[i])
    }
    if(extra) {
      const fallback=extra.step(time,dt)
      for(const i of gaps) local[i].copy(fallback[i])
    }
    return local
  }
  return {links,step,dispose}
}
