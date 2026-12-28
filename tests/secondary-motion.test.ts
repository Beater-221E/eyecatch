import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import {Bone,LoadingManager,TextureLoader,Texture,Vector3,Quaternion} from 'three'
import {detectChains,secondaryMotion,natural} from '../src/scene/secondary-motion.ts'
import {bakePose,posePlayer} from '../src/scene/pose-bake.ts'
import {validCache,fingerprint,encodePose,decodePose} from '../src/scene/pose-cache.ts'
import {loadMmd} from '../src/scene/mmd.ts'

function joint(name:string,parent?:Bone,x=0,y=-1,z=0){
  const b=new Bone()
  b.name=name
  b.position.set(x,y,z)
  parent?.add(b)
  return b
}
test('mixed language chains, inertial response, rigid length, unsupported models',()=>{
  const head=joint('頭',undefined,0,10)
  const a=joint('左ツイン01',head,2,0),b=joint('左ツイン02',a),c=joint('左ツイン03',b)
  const d=joint('Hair_R01',head,-2,0),e=joint('Hair_R02',d)
  const bones=[c,b,a,head,d,e]
  assert.equal(detectChains([head,joint('Arm',head)]).links.length,0)
  const sim=secondaryMotion(bones,detectChains(bones),natural)
  assert.equal(sim.links.length,3)
  sim.step(0,1/60)
  head.position.x+=.4
  sim.step(1/60,1/60)
  assert.ok(sim.world[0].x<sim.posed[0].x-.05)
  for(let i=0;i<180;i++) {
    sim.step(i/60,1/60)
    assert.ok(Math.abs(sim.world[0].distanceTo(sim.world[1])-1)<1e-6)
  }
  assert.ok(Math.abs(sim.world[0].x-sim.posed[0].x)<.002)
})

test('sparse pose playback is seekable, preserves non-loop endpoints, morphs and cache identity',async()=>{
  const a=joint('Ponytail01'),b=joint('Ponytail02',a)
  const bones=[a,b],morphs=[0]
  const baked=await bakePose({bones,morphs,duration:1,parameters:natural,table:detectChains(bones),cooperative:false,
    sample:t=>{a.position.x=t;morphs[0]=t},progress:()=>{}})
  assert.ok(validCache(baked,2,1,1))
  const bytes=encodePose('model:motion',baked)
  assert.deepEqual(decodePose('model:motion',bytes.buffer),baked)
  assert.throws(()=>decodePose('model:other',bytes.buffer))
  assert.throws(()=>decodePose('model:motion',bytes.buffer.slice(0,-1)))
  assert.ok(!validCache({...baked,steps:64},2,1,1))
  const play=posePlayer(baked,bones,morphs)
  for(const t of [1,.35,.13,0,.7,.14,.35]) {
    play(t,'auto')
    assert.ok(Math.abs(a.position.x-t)<1e-6)
    assert.ok(Math.abs(morphs[0]-t)<1e-6)
  }
  const x=new Uint8Array([1,2,3]),y=x.slice()
  assert.equal(await fingerprint(x.buffer),await fingerprint(y.buffer))
  y[0]++
  assert.notEqual(await fingerprint(x.buffer),await fingerprint(y.buffer))
})

const input='.local/hbs-v6.zip',dance='.local/bibideba.vmd'
test('V6 dance collision probes, loop closure and original body preservation',
  {skip:!existsSync(input)||!existsSync(dance)},async t=>{
    const name='HBS Hatsune Miku V6.pmx'
    const data=unzipSync(readFileSync(input),{filter:f=>f.name===name})[name]
    const manager=new LoadingManager(),textures=new TextureLoader(manager)
    textures.load=()=>new Texture()
    manager.addHandler(/.*/,textures)
    t.mock.method(console,'warn',()=>{})
    const {mesh,rig}=await loadMmd(data.slice().buffer,name,manager)
    t.after(()=>rig.dispose())
    const clip=rig.bind(await new File([new Uint8Array(readFileSync(dance))],'dance.vmd').arrayBuffer())
    const bones=mesh.skeleton.bones,table=detectChains(bones)
    const sim=secondaryMotion(bones,table,natural)
    const tip=bones.findIndex(b=>b.name==='左Tail16')
    const probes=bones.flatMap((b,i)=>/^スカート_[2-5]_/.test(b.name)?[i]:[])
    assert.ok(tip>=0 && probes.length===40 && sim.legCaps.length===2)
    const seg=new Vector3(),diff=new Vector3()
    function penetration(positions:Vector3[]) {
      let sum=0
      const edge=new Vector3()
      for(const i of probes) for(const leg of sim.legCaps) for(const fraction of [0,.25,.5,.75]) {
        const other=bones[i].name.endsWith('_9')?i-9:i+1
        edge.copy(positions[i]).lerp(positions[other],fraction)
        seg.subVectors(sim.posed[leg.b],sim.posed[leg.a])
        diff.subVectors(edge,sim.posed[leg.a])
        const u=Math.min(1,Math.max(0,diff.dot(seg)/seg.lengthSq()))
        sum+=Math.max(0,leg.r*(1-.22*u)-diff.addScaledVector(seg,-u).length())
      }
      return sum
    }
    let before=0,after=0,motion=0,maxTipStep=0
    const last=new Vector3()
    for(let i=0;i<=2526;i++) {
      rig.sample(i/60)
      sim.step(i/60,1/60)
      before+=penetration(sim.posed);after+=penetration(sim.world)
      motion+=sim.world[tip].distanceTo(sim.posed[tip])
      if(i) maxTipStep=Math.max(maxTipStep,last.distanceTo(sim.world[tip]))
      last.copy(sim.world[tip])
    }
    console.log({before,after,motion:motion/2527,maxTipStep,links:table.links.length})
    assert.ok(before>1 && after<before*.6)
    assert.ok(motion/2527>.1)
    const wrist=mesh.skeleton.getBoneByName('左手首')!
    rig.sample(4)
    const expected=wrist.quaternion.clone()
    const cache=await bakePose({bones,morphs:mesh.morphTargetInfluences??[],duration:clip.duration,table,parameters:natural,
      sample:s=>rig.sample(s),progress:()=>{},cooperative:false})
    const size=[...cache.rotations,...cache.positions,...cache.morphs].reduce((n,q)=>n+q.values.byteLength,cache.start.byteLength)
    console.log({size,steps:cache.steps,rotations:cache.rotations.length})
    assert.ok(validCache(cache,bones.length,mesh.morphTargetInfluences?.length??0,clip.duration))
    const sample=posePlayer(cache,bones,mesh.morphTargetInfluences??[])
    sample(0,'auto')
    const start=bones.map(b=>new Quaternion().copy(b.quaternion).normalize())
    sample(4,'quality')
    assert.ok(wrist.quaternion.clone().normalize().angleTo(expected.normalize())<.002)
    sample(clip.duration,'auto')
    for(const i of table.links) assert.ok(bones[i].quaternion.clone().normalize().angleTo(start[i])<.001,bones[i].name)
  })
