import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { zipSync } from 'fflate'
import { localAsset, validateAsset } from '../src/scene/assets.ts'
import { isFrame } from '../src/session/session.ts'

test('import chooses VRM 1.0 and ignores unrelated ZIP entries', async ()=>{
  const bytes = zipSync({
    'demo/model vrm0.0.vrm':new Uint8Array([0]),
    '__MACOSX/._model vrm 1.0.vrm':new Uint8Array([9]),
    'demo/model vrm 1.0.vrm':new Uint8Array([1]),
    'demo/source.vroid':new Uint8Array([2])
  })
  const zip = new File([bytes.slice().buffer],'test.zip')
  assert.deepEqual(new Uint8Array(await localAsset(zip,'vrm')),new Uint8Array([1]))
  await assert.rejects(localAsset(zip,'vrma'),/没有可用/)
  await assert.rejects(localAsset(new File(['hello'],'a.zip'),'vrm'),/ZIP/)
})

test('bundled clips are self-contained VRMA binaries and cannot be used as models', ()=>{
  for (const key of ['idle','dance','talking']) {
    const data = Uint8Array.from(readFileSync('public/motions/'+key+'.vrma')).buffer
    validateAsset(data,'vrma')
    assert.throws(()=>validateAsset(data,'vrm'),/模型/)
    assert.throws(()=>validateAsset(data.slice(0,34),'vrma'),/动作/)
  }
})

test('reject external image paths before the loader can fetch anything', ()=>{
  const json = JSON.stringify({extensions:{VRMC_vrm:{}},images:[{uri:'https://example.org/file.png'}]})
  const data = new ArrayBuffer(20+json.length)
  new Uint32Array(data,0,5).set([0x46546c67,2,data.byteLength,json.length,0x4e4f534a])
  new Uint8Array(data,20).set(new TextEncoder().encode(json))
  assert.throws(()=>validateAsset(data,'vrm'),/内嵌/)
})

test('synchronized stage parameters are bounded', ()=>{
  const frame = {sceneId:3,eye:[0,0,500] as [number,number,number],paused:false,t:0,topologyRevision:1}
  const stage = {motion:2,depth:-22,size:1.1}
  assert.ok(isFrame({...frame,stage}))
  assert.ok(isFrame({...frame,stage:{...stage,model:'hbs',turn:-180,size:3.6,cel:true}}))
  for (const invalid of [{depth:500},{size:Infinity},{size:1.5},{motion:5},{motion:.5},{turn:-181},{turn:NaN}])
    assert.ok(!isFrame({...frame,stage:{...stage,...invalid}}))
  assert.ok(!isFrame({...frame,stage:{...stage,model:'hbs',size:3.61}}))
  assert.ok(!isFrame({...frame,stage:{...stage,model:'hbs',cel:JSON.parse('1')}}))
  assert.ok(!isFrame({...frame,stage:{...stage,model:JSON.parse('"unknown"')}}))
})

const display = '.local/hbs-v6.glb'
test('HBS conversion preserves the full mesh and embeds static materials only',
  {skip:!existsSync(display)},()=>{
  const bytes = readFileSync(display)
  assert.equal(bytes.readUInt32LE(0),0x46546c67)
  assert.equal(bytes.readUInt32LE(8),bytes.length)
  const model = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)))
  assert.equal(model.animations,undefined)
  assert.equal(model.skins,undefined)
  assert.equal(model.materials.length,35)
  const parts = model.meshes[0].primitives
  let triangles = 0
  for (const part of parts) {
    assert.equal(model.accessors[part.attributes.POSITION].count,124315)
    triangles += model.accessors[part.indices].count/3
  }
  assert.equal(triangles,221123)
  const attr=parts[0].attributes._HBS_LIGHT
  // Earlier local exports can still be displayed without the visibility data.
  if (attr !== undefined) {
    const light=model.accessors[attr]
    assert.equal(light.type,'VEC2')
    assert.equal(light.normalized,true)
    assert.equal(light.count,124315)
    const bin=model.bufferViews[light.bufferView]
    const values=new Uint16Array(bytes.buffer,bytes.byteOffset+28+bytes.readUInt32LE(12)+bin.byteOffset,bin.byteLength/2)
    for (let channel=0;channel<2;channel++) {
      assert.ok(values.some((v,i)=>i%2===channel && v<12000))
      assert.ok(values.some((v,i)=>i%2===channel && v>53000))
    }
  }
  for (const asset of [...model.images,...model.buffers]) assert.equal(asset.uri,undefined)
  for (const map of ['normalTexture','occlusionTexture','emissiveTexture']) {
    assert.ok(model.materials.some((material: Record<string,unknown>)=>material[map]))
  }
})
