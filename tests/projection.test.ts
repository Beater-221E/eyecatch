import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Quaternion, Scene, Vector3, type WebGLRenderer } from 'three'
import { setOffAxisProjection } from '../src/core/offAxis.ts'
import { bufferRect, createViewportRenderer } from '../src/core/render-topology.ts'
import { flat, hingeChain, tiled } from '../src/core/topology-builders.ts'
import type { Quad, Surface, Vec3 } from '../src/core/types.ts'
import { viewingCenter } from '../src/adapters/layout.ts'

const camera = new PerspectiveCamera()
function near(a: number, b: number) { assert.ok(Math.abs(a-b) < 1e-7, a+' != '+b) }

test('100 rotated rectangles, all four NDC corners and interior invariance at two eyes', () => {
  let seed = 42
  function rand() { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2**32 }
  for (let i = 0; i < 100; i++) {
    const q = new Quaternion(rand()-.5, rand()-.5, rand()-.5, rand()-.5).normalize()
    const a = new Vector3(rand()*300, rand()*100, rand()*200)
    const w = 15 + rand()*500, h = 15 + rand()*350
    const point = (x: number,y: number,z=0) => new Vector3(x*w,y*h,z).applyQuaternion(q).add(a).toArray()
    const uv = [[0,0],[1,0],[0,1],[1,1],[rand(),rand()]]
    const corners = uv.slice(0,4).map(([x,y])=>point(x,y)) as unknown as Quad
    for (const eye of [point(.5,.5,450), point(rand()*3-1,rand()*3-1,20+rand()*600)]) {
      assert.ok(setOffAxisProjection(camera, corners, eye))
      for (const [u,v] of uv) {
        const p = new Vector3(...point(u,v)).project(camera)
        near(p.x,2*u-1)
        near(p.y,2*v-1)
      }
    }
  }
})

function pixel(s: Surface, eye: Vec3, p: Vector3) {
  assert.ok(setOffAxisProjection(camera, s.corners, eye))
  const { x, y, w, h } = s.viewport
  const pt = p.clone().project(camera)
  return [x+(pt.x+1)*w/2,y+(pt.y+1)*h/2]
}

test('all hinge points project to the same CSS pixels across folds', () => {
  for (const angles of [[90],[116],[180],[90,90],[117,132],[160,165,170,162]]) {
    const t = hingeChain(Array.from({ length: angles.length+1 }, () => ({ w:150, h:160 })), angles)
    const eye = viewingCenter(t, 500)
    for (let i=0; i<angles.length; i++) {
      const a = t.surfaces[i], b = t.surfaces[i+1]
      for (let k=0; k<=10; k++) {
        const p = new Vector3(...a.corners[0]).lerp(new Vector3(...a.corners[1]), k/10)
        const pa = pixel(a, [35,eye[1],eye[2]], p)
        const pb = pixel(b, [35,eye[1],eye[2]], p)
        near(pa[0],pb[0])
        near(pa[1],pb[1])
      }
    }
  }
})

test('close, edge-on and back-facing eyes never write NaN', () => {
  const quad = flat(100,200).surfaces[0].corners
  for (const z of [-5,0,1e-10,.01,2]) {
    assert.equal(setOffAxisProjection(camera, quad, [100,10,z]), z > 1e-6)
    for (const m of [camera.matrixWorldInverse, camera.projectionMatrix, camera.projectionMatrixInverse])
      assert.ok(m.elements.every(Number.isFinite))
  }
})

test('renderer shares a scene, respects owner and exact scissor, skips empty surfaces', () => {
  const scene = new Scene(), events: unknown[] = []
  const renderer = {
    setScissorTest: (v:boolean)=>events.push(v), clear:()=>events.push('clear'),
    setViewport:(...v:number[])=>events.push(v), setScissor:(...v:number[])=>events.push(v),
    clearDepth:()=>events.push('depth'), render:(s:Scene)=>{assert.equal(s,scene); events.push('render')}
  }
  const draw = createViewportRenderer(renderer as unknown as WebGLRenderer)
  const rects = [10,50,90].map(x=>({x,y:8,w:40,h:80}))
  const t = tiled(rects, ['a','b',undefined].map((owner,i)=>({id:String(i),owner,corners:flat(20,40).surfaces[0].corners})))
  assert.equal(draw(scene,t,[0,0,340],'b'),2)
  assert.deepEqual(events,[false,'clear',true,[50,8,40,80],[50,8,40,80],'depth','render',
    [90,8,40,80],[90,8,40,80],'depth','render',false])
  assert.equal(draw(scene,{revision:1,surfaces:[{...t.surfaces[2],viewport:{...rects[2], h:0}}]},[0,0,300]),0)
})

test('desktop crops round shared endpoints once across negative origins and different display sizes',()=>{
  const bounds={x:-1600,y:-380,w:4480,h:2560}
  const portrait={x:-1600,y:-380,w:1600,h:2560}
  const landscape={x:0,y:0,w:2880,h:1800}
  for(const canvas of [{width:1811,height:1035},{width:3622,height:2070},{width:2289,height:1309}]) {
    const a=bufferRect(portrait,bounds,canvas),b=bufferRect(landscape,bounds,canvas)
    assert.equal(a.x,0)
    assert.equal(a.y,0)
    assert.equal(a.h,canvas.height)
    assert.equal(a.x+a.w,b.x)
    assert.equal(b.x+b.w,canvas.width)
    assert.equal(b.y,Math.round(380*canvas.height/2560))
    assert.equal(b.y+b.h,Math.round(2180*canvas.height/2560))
  }
})

test('desktop viewport and scissor use the preview pixels after DPR and Y flip, including half-pixel ties',()=>{
  const bounds={x:-300,y:20,w:200,h:200}
  const canvas={width:0,height:0}
  let ratio=1
  const viewports:number[][]=[],scissors:number[][]=[],events:string[]=[]
  const pixels=(v:number[])=>v.map(n=>Math.round(n*ratio))
  const renderer={
    domElement:canvas,getPixelRatio:()=>ratio,
    setScissorTest:()=>{}, clear:()=>{}, clearDepth:()=>events.push('depth'),
    setViewport:(...v:number[])=>viewports.push(pixels(v)),
    setScissor:(...v:number[])=>scissors.push(pixels(v)),
    render:()=>assert.fail('drawView replaces the default render')
  }
  const scene=new Scene()
  const draw=createViewportRenderer(renderer as unknown as WebGLRenderer,(s,camera,surface)=>{
    assert.equal(s,scene)
    assert.ok(camera.isPerspectiveCamera)
    near(camera.position.z,500)
    events.push('draw '+surface.id)
  })
  const rects=[{x:0,y:100,w:100,h:100},{x:100,y:100,w:100,h:100},{x:0,y:0,w:200,h:100}]
  const topology=tiled(rects,rects.map(({w,h},i)=>({id:String(i),corners:flat(w,h).surfaces[0].corners})))
  for(ratio of [.507,.755,1.255]) {
    canvas.width=canvas.height=Math.floor(bounds.w*ratio)
    viewports.length=scissors.length=events.length=0
    assert.equal(draw(scene,topology,[0,0,500],undefined,s=>events.push('before '+s.id),bounds),3)
    const full=canvas.width,split=Math.round(full/2)
    assert.deepEqual(viewports,[[0,full-split,split,split],[split,full-split,full-split,split],[0,0,full,full-split]])
    assert.deepEqual(scissors,viewports)
    assert.deepEqual(events,['before 0','draw 0','before 1','draw 1','before 2','draw 2'])
  }
  events.length=0
  const overlap=tiled([{...rects[0]},{...rects[1],x:99}],topology.surfaces.slice(0,2))
  draw(scene,overlap,[0,0,500],undefined,undefined,bounds)
  assert.deepEqual(events,['draw 0','depth','draw 1'])
})
