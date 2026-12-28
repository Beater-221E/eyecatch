import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {unzipSync,zipSync} from 'fflate'
import {LoadingManager,Quaternion,Texture,TextureLoader,Vector3} from 'three'
import {loadMmd} from '../src/scene/mmd.ts'
import {LocalModel} from '../src/scene/local-model.ts'

const source='.local/hbs-v6.zip'
const pmxName='HBS Hatsune Miku V6.pmx'
// Two adjacent keys, rotating about Z, with Shift-JIS joint names.
function motion(joints:string[],fk=true) {
  const bytes=new ArrayBuffer(54+joints.length*2*111+20)
  const data=Buffer.from(bytes)
  data.write('Vocaloid Motion Data 0002')
  if(fk) data.write('EyeCatch FK',30)
  data.writeUInt32LE(joints.length*2,50)
  for(const [joint,name] of joints.entries()) for(const frame of [0,1]) {
    const offset=54+111*(joint*2+frame)
    data.write(name,offset,'hex')
    data.writeUInt32LE(frame,offset+15)
    data.writeFloatLE(Math.sin(.25*frame),offset+39)
    data.writeFloatLE(Math.cos(.25*frame),offset+43)
  }
  return new File([bytes],'test.vmd')
}

async function track(joints:string[],morphs:Record<string,number>,end=1) {
  const input=await motion(joints).arrayBuffer()
  const count=Object.keys(morphs).length*2
  const data=Buffer.alloc(input.byteLength+count*23)
  data.set(new Uint8Array(input))
  let offset=input.byteLength-20
  data.writeUInt32LE(count,offset)
  offset+=4
  for(const [name,value] of Object.entries(morphs)) for(const frame of [0,end]) {
    data.write(name,offset,'hex')
    data.writeUInt32LE(frame,offset+15)
    data.writeFloatLE(frame?value:0,offset+19)
    offset+=23
  }
  return data
}

test('HBS FK keys drive leg grants, interpolate, seek, and restore unkeyed joints on rebind',
  {skip:!existsSync(source)},async t=>{
    const archive=unzipSync(readFileSync(source),{filter:f=>f.name===pmxName})
    // No browser is needed for a skeleton test. Skip texture decoding.
    const manager=new LoadingManager()
    const textures=new TextureLoader(manager)
    textures.load=()=>new Texture()
    manager.addHandler(/.*/,textures)
    const warn=console.warn
    t.mock.method(console,'warn',(...args:unknown[])=>{
      if(!String(args[0]).startsWith('THREE.Material:')) warn(...args)
    })
    const {mesh,rig}=await loadMmd(archive[pmxName].slice().buffer,pmxName,manager)
    const player=new LocalModel(pmxName,mesh,[],rig)
    t.after(()=>player.dispose())
    const joint=(name:string)=>mesh.skeleton.getBoneByName(name)!.quaternion
    const relaxed=joint('左腕').clone()
    const keys=['8db691ab','8db682d082b4','8db691ab8ef1','894591ab','894582d082b4','894591ab8ef1']
    const fk=motion([...keys,'8db69872'])
    await player.loadMotion(fk)
    function check(time:number,angle:number) {
      player.update(time,0,1)
      const target=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),angle)
      for(const side of ['左','右']) for(const leg of ['足','ひざ','足首']) for(const suffix of ['','D']) {
        const name=side+leg+suffix
        assert.ok(joint(name).clone().normalize().angleTo(target)<1e-5,name+' at '+time)
      }
    }
    check(0,0)
    check(1/60,.25)
    check(.033,.5)
    check(0,0)
    check(.033,.5)
    await assert.rejects(player.loadMotion(new File(['bad'],'bad.vmd')),/VMD/)
    check(.033,.5)
    check(1/60,.25)
    await player.loadMotion(motion(keys))
    check(.033,.5)
    assert.ok(joint('左腕').angleTo(relaxed)<1e-5)
    await player.loadMotion(motion(keys,false))
    player.update(1/60,0,1)
    assert.ok(joint('左足').angleTo(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.25))>.01)

    const mouth='82a0',blink='82dc82ce82bd82ab'
    const body=await track(keys,{[mouth]:.2})
    const pack=zipSync({
      '表情.vmd':await track(['8db69872'],{[mouth]:.4,[blink]:.1},2),
      '口型.vmd':await track([],{[mouth]:.9,[blink]:.5}),
      '目線.vmd':await track(['97bc96da'],{[mouth]:.3,[blink]:.6}),
      '身体.vmd':body
    })
    await player.loadMotion(new File([pack.slice().buffer],'motion.zip'))
    assert.equal(player.choices[0],'身体.vmd')
    assert.equal(Math.round(player.duration(0)*1000),33)
    const weight=(name:string)=>mesh.morphTargetInfluences![mesh.morphTargetDictionary![name]]
    const expression=(factor:number)=>{
      assert.ok(Math.abs(weight('あ')-.9*factor)<1e-5)
      assert.ok(Math.abs(weight('まばたき')-.6*factor)<1e-5)
      assert.ok(joint('左腕').clone().normalize().angleTo(relaxed)<1e-5)
      assert.ok(Math.abs(joint('両目').clone().normalize().angleTo(new Quaternion())-.5*factor)<1e-5)
    }
    check(.033,.5)
    expression(1)
    check(.033,.5)
    expression(1)
    player.update(.033,-1,1)
    expression(0)
    check(0,0)
    expression(0)
    check(.033,.5)
    expression(1)
    check(0,0)
    expression(0)
    check(1/60,.25)
    expression(.5)
    const bad=zipSync({'body.vmd':body,'face.vmd':new Uint8Array([1])})
    await assert.rejects(player.loadMotion(new File([bad.slice().buffer],'bad.zip')),/VMD/)
    expression(.5)
    check(.033,.5)
    expression(1)
    const pending=player.loadMotion(fk)
    player.clearMotion()
    await assert.rejects(pending,{name:'AbortError'})
    expression(0)
    assert.deepEqual(player.choices,[])
    assert.equal(player.duration(0),0)
  })
