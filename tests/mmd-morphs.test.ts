import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,Mesh,Vector3} from 'three'
import {deferMmdMorphs} from '../src/scene/mmd-morphs.ts'

test('unused MMD expressions leave no dense renderer targets and restore exact positions and binding indices',()=>{
  const geometry=new BufferGeometry()
  const base=new Float32BufferAttribute([0,0,0,1,0,0,-1,3,0,1,2,3],3)
  geometry.setAttribute('position',base)
  const mouth=base.clone(),whole=base.clone()
  mouth.name='あ'
  mouth.setXYZ(2,-1.25,3.00000024,-0)
  whole.name='全体'
  whole.array.fill(15)
  geometry.morphAttributes.position=[mouth,whole]
  const mesh=new Mesh(geometry)
  const weights=mesh.morphTargetInfluences!,indices=mesh.morphTargetDictionary!
  const enable=deferMmdMorphs(mesh)!
  assert.equal(geometry.morphAttributes.position,undefined)
  const shell=new Mesh(new BufferGeometry())
  shell.geometry.morphAttributes=geometry.morphAttributes
  mesh.add(shell)
  let releases=0
  for(const g of [geometry,shell.geometry]) g.addEventListener('dispose',()=>releases++)
  for(let i=1;i<=3;i++) {
    enable(true)
    const targets=shell.geometry.morphAttributes.position!
    assert.equal(targets.length,2)
    assert.deepEqual(targets.map(t=>t.name),['あ','全体'])
    assert.deepEqual(targets[0].array,mouth.array)
    assert.deepEqual(targets[1].array,whole.array)
    assert.equal(mesh.morphTargetInfluences,weights)
    assert.equal(mesh.morphTargetDictionary,indices)
    weights[indices['あ']]=.5
    assert.equal(mesh.getVertexPosition(2,new Vector3()).x,-1.125)
    weights[indices['あ']]=0
    enable(true)
    assert.equal(shell.geometry.morphAttributes.position,targets)
    enable(false)
    enable(false)
    assert.equal(releases,2*i)
    assert.equal(shell.geometry.morphAttributes.position,undefined)
    assert.equal(mesh.getVertexPosition(2,new Vector3()).x,-1)
  }
})

test('relative and mixed attribute morphs stay on the original path',()=>{
  const geometry=new BufferGeometry()
  const base=new Float32BufferAttribute([1,2,3],3)
  geometry.setAttribute('position',base)
  geometry.morphAttributes.position=[base.clone()]
  const mesh=new Mesh(geometry)
  geometry.morphTargetsRelative=true
  assert.equal(deferMmdMorphs(mesh),undefined)
  geometry.morphTargetsRelative=false
  geometry.morphAttributes.normal=[base.clone()]
  assert.equal(deferMmdMorphs(mesh),undefined)
  assert.equal(geometry.morphAttributes.position.length,1)
})
