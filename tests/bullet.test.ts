import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Bone} from 'three'
import {type MmdPhysics,planRig} from '../src/scene/bullet-rig.ts'
import {bulletMotion} from '../src/scene/bullet.ts'
import {detectChains,natural,settings} from '../src/scene/secondary-motion.ts'
import {bakePose,posePlayer} from '../src/scene/pose-bake.ts'
import {validCache} from '../src/scene/pose-cache.ts'

function chain(prefix:string) {
  const bones=Array.from({length:5},(_,i)=>{
    const b=new Bone()
    b.name=i?prefix+i:'anchor'
    b.position.y=i?-1:2
    return b
  })
  for(let i=1;i<5;i++) bones[i-1].add(bones[i])
  const zero=[0,0,0]
  const data:MmdPhysics={
    rigidBodies:bones.map((_,i)=>({boneIndex:i,type:i===0?0:i===1?2:1,shapeType:i%3,
      width:.12,height:.65,depth:.16,weight:1,friction:.3,restitution:0,groupIndex:0,groupTarget:65535,
      rotation:zero,position:[0,-.5,0],positionDamping:.25,rotationDamping:.33})),
    constraints:bones.slice(1).map((_,i)=>({rigidBodyIndex1:i,rigidBodyIndex2:i+1,position:[0,1-i,0],
      rotation:zero,translationLimitation1:zero,translationLimitation2:zero,
      rotationLimitation1:zero,rotationLimitation2:zero,springPosition:zero,springRotation:[1,1,1]}))
  }
  return {bones,table:detectChains(bones),data}
}

test('Bullet planning respects anchors, artist limits and authored motion, with conservative fallback',()=>{
  for(const name of ['右ツイン','双马尾','Hair','裙摆','スカート','skirt']) {
    const {data,table}=chain(name)
    assert.equal(planRig(data,table,new Set())?.flexible.size,4)
    data.constraints[2].rotationLimitation1=[-.2,0,0]
    const native=planRig(data,table,new Set([1]))!
    assert.equal(native.flexible.size,0)
    assert.deepEqual([...native.drivers.keys()],[2,3,4])
    assert.equal(planRig(data,table,new Set([1,2,3,4])),undefined)
    data.rigidBodies[0].type=1
    assert.equal(planRig(data,table,new Set()),undefined)
    data.rigidBodies[0].type=0
    data.rigidBodies[1].width=NaN
    assert.equal(planRig(data,table,new Set()),undefined)
  }
  assert.equal(settings({solver:'light'}).solver,'light')
  assert.equal(settings({solver:'bullet'}).solver,'bullet')
  assert.equal(settings({}).solver,undefined)
})

test('real Bullet wasm drives connected bones regardless of their names and is disposable before playback',async()=>{
  const {data,bones,table}=chain('custom')
  assert.equal(table.links.length,0)
  data.constraints.forEach(c=>{c.rotationLimitation1=[-.5,-.2,-.5];c.rotationLimitation2=[.5,.2,.5]})
  const plan=planRig(data,table,new Set())!
  const solver=await bulletMotion(bones,table,plan,natural)
  const cache=await bakePose({bones,morphs:[],duration:1,parameters:natural,solver,cooperative:false,
    progress:()=>{},sample:t=>{bones[0].position.x=.5*Math.sin(2*Math.PI*t)}}).finally(()=>solver.dispose())
  assert.ok(validCache(cache,bones.length,0,1))
  assert.ok(cache.rotations.some(t=>t.index>0 && t.values.some((n,i)=>i%4===2 && Math.abs(n)>.015)))
  const play=posePlayer(cache,bones,[])
  play(.25,'auto')
  assert.equal(bones[0].position.x,.5)
  play(1,'auto')
  for(const track of cache.rotations) assert.deepEqual(track.values.slice(0,4),track.values.slice(-4))
})

test('partial rigs retain authored keys and have a light fallback for missing hair bodies',async()=>{
  const {bones,data}=chain('skirt')
  const hair=new Bone(),tip=new Bone()
  hair.name='双马尾1'
  tip.name='双马尾2'
  tip.position.y=-1
  hair.add(tip)
  bones[0].add(hair)
  bones.push(hair,tip)
  const table=detectChains(bones)
  table.links=table.links.filter(i=>i!==1)
  const plan=planRig(data,table,new Set([1]))!
  const solver=await bulletMotion(bones,table,plan,natural)
  try {
    assert.ok(solver.links.includes(5) && !solver.links.includes(1))
    solver.step(0,1/60)
    bones[0].position.x=.2
    const result=solver.step(1/60,1/60)
    assert.ok(Math.abs(result[5].z)>.01)
  } finally {solver.dispose()}
})
