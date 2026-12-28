import {test} from 'node:test'
import assert from 'node:assert/strict'
import {zipSync} from 'fflate'
import {AnimationClip,BoxGeometry,Group,Mesh,VectorKeyframeTrack} from 'three'
import {VRMExpression,VRMExpressionManager,type VRM} from '@pixiv/three-vrm'
import {VRMAnimation} from '@pixiv/three-vrm-animation'
import {detectMotionTracks,motionPack} from '../src/scene/motion-pack.ts'
import {LocalModel} from '../src/scene/local-model.ts'
import {Performer} from '../src/scene/performer.ts'

function pack(entries:Record<string,Uint8Array>) {
  return new File([zipSync(entries).slice().buffer],'dance.zip')
}

test('motion matching ignores cameras, other dances and incompatible formats',()=>{
  assert.deepEqual(detectMotionTracks(['相机.vmd','lighting.vmd','カメラ.vmd']),{})
  assert.deepEqual(detectMotionTracks([
    'Pack/他_表情.vmd','Pack/リン_目線.vmd','Pack/リン_口パク.vmd',
    'Pack/リン_表情.vmd','Pack/リン_全身.vmd','Pack/リン_表情.vrma','Other/face.vmd'
  ]),{body:'Pack/リン_全身.vmd',eyes:'Pack/リン_目線.vmd',lip:'Pack/リン_口パク.vmd',face:'Pack/リン_表情.vmd'})
  assert.deepEqual(detectMotionTracks([
    'body\\Song.BVH','表情/Song.vrma','lip-sync/Song.vrma','EyeS/Song.vrma','其他/口型.vmd'
  ]),{body:'body\\Song.BVH',face:'表情/Song.vrma',lip:'lip-sync/Song.vrma',eyes:'EyeS/Song.vrma'})
  assert.deepEqual(detectMotionTracks(['solo.vmd']),{body:'solo.vmd'})
  assert.deepEqual(detectMotionTracks(['Song.vmd','Song/表情.vmd','Other/口型.vmd']),{
    body:'Song.vmd',face:'Song/表情.vmd'
  })
})

test('motion.json uses relative names and can disable auto-detected sidecars',async()=>{
  const bytes=new Uint8Array([1])
  const manifest=(values:object)=>pack({
    'Data/MOTION.json':Buffer.from(JSON.stringify(values)),
    'Data/Body.vmd':bytes,'Data/X.vmd':bytes,'Data/y.vmd':new Uint8Array([2]),
    'Data/eyes.vmd':bytes,'Data/lip.vmd':bytes
  })
  const {name,extra}=await motionPack(manifest({body:'x.VMD',face:'./Y.vmd',eyes:false}),'vmd')
  assert.equal(name,'Data/X.vmd')
  assert.equal(new Uint8Array(extra.face!)[0],2)
  assert.equal(new Uint8Array(extra.lip!)[0],1)
  assert.equal(extra.eyes,undefined)
  await assert.rejects(motionPack(manifest({lip:'missing.vmd'}),'vmd'),/motion\.json/)
  await assert.rejects(motionPack(manifest({body:'https://example.org/Body.vmd'}),'vmd'),/motion\.json/)
  await assert.rejects(motionPack(manifest({face:'y.vmd'}),'vrma'),/motion\.json/)
})

test('embedded clips return to the original pose on -1 and resume at the same timestamp',()=>{
  const root=new Mesh(new BoxGeometry())
  const track=new VectorKeyframeTrack('.position',[0,1],[0,0,0,1,0,0])
  const player=new LocalModel('test.glb',root,[new AnimationClip('walk',1,[track])])
  player.update(.5,0,1)
  assert.equal(root.position.x,.5)
  player.update(.5,-1,1)
  assert.equal(player.duration(-1),0)
  assert.equal(root.position.x,0)
  player.update(.5,0,1)
  assert.equal(root.position.x,.5)
  player.dispose()
})

// A tiny binary VRMA with a hip translation and named expression curves.
function vrma(values:Record<string,number>,seconds=4) {
  const channels=Object.keys(values)
  const bin=Buffer.from(new Float32Array([0,seconds,...Object.values(values).flatMap(v=>[0,0,0,v,0,0])]).buffer)
  const preset=Object.fromEntries(channels.slice(1).map((key,i)=>[key,{node:i+1}]))
  const json=JSON.stringify({
    asset:{version:'2.0'},extensionsUsed:['VRMC_vrm_animation'],
    extensions:{VRMC_vrm_animation:{specVersion:'1.0',humanoid:{humanBones:{hips:{node:0}}},expressions:{preset}}},
    scene:0,scenes:[{nodes:channels.map((_,i)=>i)}],
    nodes:channels.map(name=>({name,translation:[0,1,0]})),
    buffers:[{byteLength:bin.length}],bufferViews:[{buffer:0,byteLength:bin.length}],
    accessors:[0,...channels].map((_,i)=>({bufferView:0,byteOffset:i?8+(i-1)*24:0,
      componentType:5126,count:2,type:i?'VEC3':'SCALAR'})),
    animations:[{samplers:channels.map((_,i)=>({input:0,output:i+1})),
      channels:channels.map((_,i)=>({sampler:i,target:{node:i,path:'translation'}}))}]
  })
  const bytes=Buffer.from(json.padEnd(Math.ceil(json.length/4)*4))
  const header=new Uint32Array([0x46546c67,2,28+bytes.length+bin.length,bytes.length,0x4e4f534a])
  return Buffer.concat([Buffer.from(header.buffer),bytes,Buffer.from(new Uint32Array([bin.length,0x004e4942]).buffer),bin])
}

test('VRMA layers share one clock, retain body motion and release expression weights on standby',async t=>{
  const scene=new Group(), hips=new Mesh(new BoxGeometry()),expressionManager=new VRMExpressionManager()
  hips.name='hips'
  scene.add(hips)
  for(const name of ['happy','blink','aa']) {
    const expression=new VRMExpression(name)
    expressionManager.registerExpression(expression)
    scene.add(expression)
  }
  let updates=0
  const vrm={scene,meta:{metaVersion:'1',name:'Test',authors:[]},expressionManager,
    humanoid:{getRawBoneNode:()=>null,getNormalizedBoneNode:()=>hips,normalizedHumanBones:{hips:{node:hips}},
      normalizedRestPose:{hips:{position:[0,1,0]}},update:()=>{}},update:()=>updates++} as unknown as VRM
  const idle=new VRMAnimation()
  idle.duration=5
  idle.restHipsPosition.y=1
  idle.humanoidTracks.translation.set('hips',new VectorKeyframeTrack('hips.position',[0,5],[0,1,0,1,1,0]))
  const player=new Performer(vrm,[idle,idle,idle],true)
  t.after(()=>player.dispose())
  const body=vrma({hips:2,happy:0})
  await player.loadMotion(pack({
    'face.vrma':vrma({hips:100,happy:1,blink:0,aa:0}),
    'lip.vrma':vrma({hips:200,aa:.5,happy:0}),
    'body.vrma':body,'eyes.vrma':vrma({hips:300,blink:1,aa:1},8)
  }))
  assert.equal(player.duration(4),4)
  assert.equal(player.duration(-1),0)
  const check=(factor:number)=>{
    assert.equal(hips.position.x,factor*2)
    assert.equal(expressionManager.getValue('happy'),factor)
    assert.equal(expressionManager.getValue('aa'),factor*.5)
    assert.equal(expressionManager.getValue('blink'),factor*.5)
  }
  player.update(2,4,1)
  check(.5)
  player.update(2,4,1)
  assert.equal(updates,1)
  player.update(2,-1,1)
  check(0)
  player.update(3,-1,1)
  assert.equal(updates,2)
  player.update(2,4,1)
  check(.5)
  await assert.rejects(player.loadMotion(pack({'body.vrma':body,'lip.vrma':Buffer.from('bad')})),/VRMA/)
  player.update(1,4,1)
  check(.25)
  player.update(0,4,1)
  check(0)
  await player.loadMotion(pack({'body.vrma':body}))
  player.update(3.7,4,1)
  assert.equal(expressionManager.getValue('blink'),1)
})
