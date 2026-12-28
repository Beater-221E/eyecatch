import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DoubleSide, MeshToonMaterial, Texture } from 'three'
import { createMmdLook } from '../src/scene/mmd-cel.ts'
import { defaultProfile } from '../src/scene/render-profile.ts'

test('PMX soft light uses the material slots on a shared atlas and restores the original materials',()=>{
  const map=new Texture()
  const original=['颜2','髮','髮2','目','白目','神之眼','髮+'].map(name=>
    new MeshToonMaterial({name,map,side:DoubleSide,alphaTest:.3,transparent:true}))
  const mesh={material:original}
  const look=createMmdLook(mesh)!
  assert.ok(look)
  const profile=defaultProfile()
  look.apply(true,profile)
  const toon=mesh.material
  assert.equal(toon.length,original.length)
  assert.equal(toon[6],original[6])
  assert.equal(toon[1].customProgramCacheKey(),toon[2].customProgramCacheKey())
  assert.notEqual(toon[1].customProgramCacheKey(),toon[3].customProgramCacheKey())
  assert.notEqual(toon[3].customProgramCacheKey(),toon[5].customProgramCacheKey())
  for(const part of toon) {
    assert.equal(part.side,DoubleSide)
    assert.equal(part.transparent,true)
    assert.equal(part.alphaTest,.3)
    assert.equal(part.map,map)
  }
  look.apply(false,profile)
  assert.equal(mesh.material,original)
  look.apply(true,{...profile,hair:0,face:0})
  assert.equal(mesh.material,toon)
  let released=0
  for(const m of toon) m.addEventListener('dispose',()=>released++)
  look.dispose()
  assert.equal(mesh.material,original)
  assert.equal(released,original.length-1)
})

test('incomplete PMX slots cannot enable a misleading material slider',()=>{
  for(const slots of [['顔','白目','髪'],['顔','目','髮+'],['face','hair','eyebrows'],['0','1','2']]) {
    const material=slots.map(name=>new MeshToonMaterial({name}))
    assert.equal(createMmdLook({material}),undefined)
  }
})
