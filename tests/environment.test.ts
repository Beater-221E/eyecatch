import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  AnimationClip, Bone, Box3, BoxGeometry, Camera, Color, Light, Mesh,
  NumberKeyframeTrack, ShaderMaterial, Vector3
} from 'three'
import {strToU8, zipSync} from 'fflate'
import {environmentPackage} from '../src/scene/environment-package.ts'
import {LocalModel} from '../src/scene/local-model.ts'
import {concertId, createWorld} from '../src/scene/world.ts'

const json=(value:unknown)=>strToU8(JSON.stringify(value))
const zip=(files:Record<string,Uint8Array>)=>new File([zipSync(files).slice().buffer],'room.zip')
const preset=(options:object)=>new File([JSON.stringify(options)],'scene.json')

test('a scene manifest can select separate local geometry and sky inside a nested folder',async()=>{
  const {model,image,options}=await environmentPackage(zip({
    'other.glb':new Uint8Array([0]),
    'Room/scene.json':json({version:1,model:'MMD/stage.pmx',background:'../SKY.HDR',scale:1.2}),
    'Room/mmd/stage.pmx':new Uint8Array([1]),
    'Room/mmd/textures/wood.jpg':new Uint8Array([2]),
    'sky.hdr':new Uint8Array([3])
  }))
  assert.equal(model?.name,'Room/mmd/stage.pmx')
  assert.equal(model?.files.get('room/mmd/textures/wood.jpg')?.[0],2)
  assert.equal(image?.name,'sky.hdr')
  assert.equal(options.scale,1.2)
  const automatic=await environmentPackage(zip({
    'Texture.jpg':new Uint8Array([4]),'Room.PMD':new Uint8Array([5])
  }))
  assert.equal(automatic.model?.name,'Room.PMD')
  assert.equal(automatic.image,undefined)
})

test('invalid scene settings and external references fail before the old scene is detached',async()=>{
  const world=createWorld()
  await world.setEnvironment(preset({version:1,background:'#17223b',floor:false,
    lighting:{color:'#e5edff',intensity:1.4,ambient:.5}}))
  world.update(concertId,0)
  const first=world.concert.environment!
  assert.equal((world.scene.background as Color).getHex(),0x17223b)
  assert.equal(world.stars.children.length,0)
  for(const invalid of [{scale:-1},{rotation:400},{position:[0,0]},{version:2},
    {lighting:{intensity:11}},{lighting:{color:'bad'}},{floor:'yes'}]) {
    await assert.rejects(world.setEnvironment(preset({background:'#ffffff',...invalid})),/scene\.json/)
  }
  for(const background of ['https://example.invalid/sky.jpg','missing.png','data:image/jpeg,abc']) {
    await assert.rejects(world.setEnvironment(zip({'scene.json':json({background})})),/scene\.json/)
  }
  assert.equal(world.concert.environment,first)
  assert.equal(first.group.parent,world.concert.scenery)
  const pending=world.setEnvironment(preset({background:'#cccccc'}))
  await world.setEnvironment()
  await pending
  assert.equal(world.extraEnvironment,false)
  assert.equal(first.group.parent,null)
})

// A zero-height glTF floor with a private camera. It is usable as a stage,
// but would be rejected as a character.
function triangle(uri?:string) {
  const bytes=new Float32Array([0,0,0,1,0,0,0,0,1])
  const gltf={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],
    nodes:[{mesh:0},{camera:0}],cameras:[{type:'perspective',perspective:{yfov:.8,znear:.1}}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    buffers:[{byteLength:bytes.byteLength,uri}],bufferViews:[{buffer:0,byteLength:bytes.byteLength}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,0,1]}]}
  if(uri) return new File([JSON.stringify(gltf)],'room.gltf')
  const data=json(gltf)
  const size=Math.ceil(data.length/4)*4
  const buffer=new ArrayBuffer(28+size+bytes.byteLength)
  new Uint32Array(buffer,0,5).set([0x46546c67,2,buffer.byteLength,size,0x4e4f534a])
  new Uint8Array(buffer,20,size).fill(32).set(data)
  new Uint32Array(buffer,20+size,2).set([bytes.byteLength,0x004e4942])
  new Float32Array(buffer,28+size).set(bytes)
  return new File([buffer],'room.glb')
}

test('floor meshes keep the performer, camera and playback independent and release their resources on removal',async()=>{
  const world=createWorld(),concert=world.concert
  const player=new LocalModel('example.glb',new Mesh(new BoxGeometry()),[])
  concert.replace(player)
  concert.background='plain'
  concert.size=1.7
  concert.motion=0
  world.update(concertId,0)
  const oldPosition=player.mount.position.clone()
  assert.equal(concert.scenery.children.length,0)
  await world.setEnvironment(triangle())
  world.update(concertId,100)
  const stage=concert.environment!.group
  assert.equal(stage.parent,concert.scenery)
  assert.equal(player.mount.parent,concert.placement)
  assert.deepEqual(player.mount.position,oldPosition)
  assert.equal(concert.player,player)
  assert.equal(concert.motion,0)
  const bounds=new Box3().setFromObject(stage)
  assert.equal(bounds.getSize(new Vector3()).x,1100)
  assert.equal(bounds.min.y,-104)
  let disposed=false
  stage.traverse(node=>{
    assert.ok(!(node instanceof Camera || node instanceof Light))
    if(node instanceof Mesh) node.geometry.addEventListener('dispose',()=>{disposed=true})
  })
  await assert.rejects(world.setEnvironment(triangle('https://example.invalid/remote.bin')))
  assert.equal(concert.environment?.group,stage)
  assert.equal(disposed,false)
  await world.setEnvironment()
  world.update(concertId,200)
  assert.equal(disposed,true)
  assert.equal(stage.parent,null)
  assert.deepEqual(player.mount.position,oldPosition)
  assert.equal((world.scene.background as Color).getHex(),0xe4e5ef)
  player.dispose()
})

test('the contact shadow follows each sole through zoom, turns, a lifted leg and a background change',async()=>{
  const world=createWorld(),concert=world.concert
  const root=new Mesh(new BoxGeometry(70,216,30))
  const ankles=[10,-10].map((x,index)=>{
    const ankle=new Bone(),toe=new Bone(),side=index?'右':'左'
    ankle.name=side+'足首'
    toe.name=side+'つま先'
    ankle.position.set(x,-100,0)
    toe.position.set(0,-6,10)
    root.add(ankle)
    ankle.add(toe)
    return ankle
  })
  const clip=new AnimationClip('step',1,[new NumberKeyframeTrack('.position[y]',[0,1],[0,1])])
  const player=new LocalModel('dance.pmx',root,[clip],{
    bind:()=>clip,clear(){},dispose(){},sample:t=>{ankles[0].position.y=-100+25*t}
  })
  concert.replace(player)
  concert.background='plain'
  concert.motion=0
  concert.size=1.65
  concert.turn=39
  world.update(concertId,0)
  const plane=concert.placement.children.find(node=>node instanceof Mesh && node.material instanceof ShaderMaterial)!
  assert.ok(plane instanceof Mesh)
  const {leftFoot,rightFoot,solid}=plane.material.uniforms
  assert.equal(solid.value,true)
  assert.ok(Math.abs(leftFoot.value.x-10)<1e-6)
  assert.equal(leftFoot.value.z,1)
  assert.equal(rightFoot.value.z,1)
  await world.setEnvironment(preset({background:'#445566'}))
  world.update(concertId,900)
  assert.equal(solid.value,false)
  assert.equal(leftFoot.value.z,0)
  assert.equal(rightFoot.value.z,1)
  assert.ok(Math.abs(rightFoot.value.x+10)<1e-6)
  assert.equal(world.scene.matrixWorldAutoUpdate,false)
  assert.equal(player.mount.matrixWorld.elements[14],concert.depth)
  player.dispose()
})
