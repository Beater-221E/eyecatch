import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { Ajv } from 'ajv'
import { flat, hingeChain, manual } from '../src/core/topology-builders.ts'
import { buildLayout, defaults, fromQuery, gridN } from '../src/adapters/layout.ts'
import { SimAdapter } from '../src/adapters/sim.ts'

test('all fixtures pass JSON schema and geometry validation', () => {
  const check = new Ajv().compile(JSON.parse(readFileSync('docs/topology.schema.json','utf8')))
  for (const file of readdirSync('tests/fixtures')) {
    const json = JSON.parse(readFileSync('tests/fixtures/'+file,'utf8'))
    assert.equal(check(json),true, JSON.stringify(check.errors))
    const t = manual(json)
    assert.deepEqual(t,json)
    assert.ok(Object.isFrozen(t.surfaces[0].corners[0]))
    assert.ok(!Object.isFrozen(json.surfaces))
  }
})

test('interior angle sign, shared edge and planar limit', () => {
  const p = {w:150,h:160}
  const [a,b] = hingeChain([p,p],[90]).surfaces
  assert.deepEqual(a.corners[0],[-75,0,0])
  assert.deepEqual(a.corners[2],[-75,160,0])
  assert.deepEqual(b.corners[2],a.corners[0])
  assert.equal(b.corners[0][2],160)
  assert.ok(Math.abs(b.corners[0][1]) < 1e-9)
  assert.ok(hingeChain([p,p],[180]).surfaces.every(s=>s.corners.every(c=>c[2] === 0)))
  const three = hingeChain([p,p,p],[116,90]).surfaces
  for (let i=0;i<2;i++) assert.deepEqual(three[i].corners.slice(0,2),three[i+1].corners.slice(2))
})

test('asymmetric native crease is excluded and the measured viewports are retained', () => {
  const t = buildLayout(defaults,{x:0,y:0,w:390,h:844},2,1,{angles:[116],creases:[{x:0,y:399,w:390,h:10}]})
  assert.deepEqual(t.surfaces.map(s=>s.viewport),[{x:0,y:409,w:390,h:435},{x:0,y:0,w:390,h:399}])
})

test('resize keeps native crease inside the canvas while awaiting new hardware data',async()=>{
  const sim = new SimAdapter(defaults,{x:0,y:0,w:390,h:844})
  await sim.init()
  sim.configure(defaults,{angles:[90],creases:[{x:0,y:417,w:390,h:10}]})
  sim.resize({x:0,y:0,w:195,h:422},2)
  assert.deepEqual(sim.topology().surfaces.map(s=>s.viewport),[
    {x:0,y:213.5,w:195,h:208.5},{x:0,y:0,w:195,h:208.5}
  ])
  const before = sim.topology()
  assert.throws(()=>sim.resize({x:0,y:0,w:1,h:.01},1))
  assert.equal(sim.topology(),before)
})

test('arbitrary grid counts cover every drawing-buffer pixel once even at fractional DPR', () => {
  for (const dpr of [1,1.25,1.5,2]) {
    const box = {x:0,y:0,w:199/dpr,h:127/dpr}
    for (const n of [1,2,3,4,5,7,12,37,101,1024]) {
      const cells = gridN(n,box,.5,1,dpr).surfaces
      assert.equal(cells.length,n)
      const pixels = new Uint8Array(199*127)
      for (const {viewport:v} of cells) {
        const [x,y,w,h] = [v.x,v.y,v.w,v.h].map(i=>Math.round(i*dpr))
        assert.ok(x>=0 && x+w<=199 && y>=0 && y+h<=127)
        for(let j=y;j<y+h;j++) for(let k=x;k<x+w;k++) pixels[j*199+k]++
      }
      assert.ok(pixels.every(x=>x===1))
    }
  }
})

test('bad dimensions, geometry, ids and angles fail before publishing', async () => {
  const p = {w:100,h:50}
  assert.throws(()=>hingeChain([p,p],[185]))
  const adapter = new SimAdapter(fromQuery(new URLSearchParams('topo=grid12')),{x:0,y:0,w:390,h:844})
  await adapter.init()
  const before = adapter.topology()
  let changes = 0
  const unsubscribe = adapter.subscribe(()=>changes++)
  assert.equal(before.surfaces.length,12)
  const s = flat(100,100).surfaces[0]
  for (const surfaces of [[s,s],[],[{...s,viewport:{x:0,y:0,w:1,h:0}}],
    [{...s,viewport:{x:0,y:0,w:1,h:2}}],[{...s,corners:[[0,0,0],[1,0,0],[0,1,0],[1,1,1]]}]])
    assert.throws(()=>adapter.import({revision:0,surfaces}))
  adapter.resize({x:0,y:0,w:0,h:0},1)
  assert.equal(before,adapter.topology())
  adapter.configure(defaults)
  assert.equal(changes,1)
  assert.equal(adapter.topology().revision,before.revision+1)
  unsubscribe()
  adapter.configure(defaults)
  assert.equal(changes,1)
})
