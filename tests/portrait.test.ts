import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { setOffAxisProjection } from '../src/core/offAxis.ts'
import type { Surface, Vec3 } from '../src/core/types.ts'
import { desktopLayout, surfacePoint, type ScreenTuning } from '../src/desktop/layout.ts'
import { invalidPlane, viewerAt, viewerMotion, viewerPoint } from '../src/desktop/viewer.ts'
import { filmPoint,portraitCamera,viewAngles } from '../src/desktop/orbit.ts'
import { previewPlane } from '../src/desktop/preview-plane.ts'

// Different pitches, with the middle of both adjacent edges at the same height.
const screens=[
  {id:'a',x:0,y:0,w:2880,h:1800,primary:true,diagonalMm:356},
  {id:'b',x:2880,y:-380,w:1600,h:2560,primary:false,diagonalMm:406}
]
function span(pose:ScreenTuning[string]) {
  const {topology,scale}=desktopLayout(screens,'span','',{b:pose})
  const seat=viewerPoint({xMm:18,yMm:12,distanceMm:600},scale)
  return {surfaces:topology.surfaces,scale,seat}
}
function near(actual:number,expected:number) {
  assert.ok(Math.abs(actual-expected)<1e-7,`${actual} != ${expected}`)
}

// Invert the preview's oblique screen mapping after rendering a vertex.
function fromPanel(ndc:Vector3,surface:Surface,seat:Vec3) {
  return filmPoint(surfacePoint(surface,{x:ndc.x*50,y:ndc.y*50}),seat)
}
for(const [name,pose] of Object.entries({flat:{},folded:{yaw:42},tilted:{yaw:35,pitch:-12,roll:8}})) {
  test(name+' mixed-PPI panels form one orbit and keep the face fixed on the seam',()=>{
    const {surfaces,seat}=span(pose)
    const rig=portraitCamera(),camera=new PerspectiveCamera()
    const seam=filmPoint(surfacePoint(surfaces[0],{x:50,y:0}),seat)
    for(const z of [-70,12,60]) {
      // The focus is intentionally off centre, matching a close-up eye point.
      const focus=new Vector3(6,58,z+29)
      const initial=new Vector3(0,0,seat[2])
      const radius=initial.distanceTo(focus)
      const expected=filmPoint(focus.toArray(),[0,0,seat[2]])
      const anchor={x:seam.x-expected.x,y:seam.y-expected.y}
      for(const yaw of [0,-.6,.5]) for(const pitch of [-.26,0,.28]) {
        rig.orbit(focus,seat,{yaw,pitch})
        const eyePositions:Vector3[]=[]
        for(const surface of surfaces) {
          assert.ok(setOffAxisProjection(camera,surface.corners,seat))
          rig.startPanel(camera)
          rig.background(camera,[seat[0]+48,seat[1]-31,seat[2]])
          const grid=new Vector3(42,37,0).project(camera)
          const room=fromPanel(grid,surface,seat)
          near(room.x,42)
          near(room.y,37)
          rig.portrait(camera,anchor)
          eyePositions.push(camera.position.clone())
          near(camera.position.distanceTo(focus),radius)
          const axis=camera.position.clone().sub(focus)
          near(Math.atan2(axis.x,axis.z),yaw+Math.atan2(-focus.x,seat[2]-focus.z))
          near(Math.asin(axis.y/radius),pitch+Math.asin(-focus.y/radius))
          const ndc=focus.clone().project(camera)
          near(ndc.x,surface===surfaces[0]?1:-1)
          near(ndc.y,0)
          near(ndc.unproject(camera).distanceTo(focus),0)
          // Every depth must agree with a single centred perspective camera,
          // including screen points just outside a panel's physical rectangle.
          for(const v of [new Vector3(35,44,z-34),new Vector3(-15,42,z+54)]) {
            const actual=fromPanel(v.clone().project(camera),surface,seat)
            const local=v.clone().applyMatrix4(camera.matrixWorldInverse)
            near(actual.x,anchor.x-seat[2]*local.x/local.z)
            near(actual.y,anchor.y-seat[2]*local.y/local.z)
          }
        }
        near(eyePositions[0].distanceTo(eyePositions[1]),0)
      }
    }
  })
}
test('wallpaper previews undo the same physical eye warp even while zoomed',()=>{
  const {surfaces,seat}=span({yaw:42,pitch:5})
  const rig=portraitCamera(),camera=new PerspectiveCamera()
  const focus=new Vector3(-4,42,29),anchor={x:126,y:-10}
  const expected=filmPoint(focus.toArray(),[0,0,seat[2]])
  expected.x+=anchor.x
  expected.y+=anchor.y
  for(const zoom of [undefined,0,1]) {
    const frame=previewPlane(surfaces,seat,800,544,zoom)
    const fixed=frame.pixel(expected)
    for(const dx of [-60,0,70]) {
      const live:Vec3=[seat[0]+dx,seat[1]-.32*dx,seat[2]]
      const preview=previewPlane(surfaces,seat,800,544,zoom,live)
      near(preview.width,frame.width)
      near(preview.height,frame.height)
      rig.orbit(focus,seat,{yaw:.007*dx,pitch:-.002*dx})
      surfaces.forEach((surface,i)=>{
        assert.ok(setOffAxisProjection(camera,surface.corners,live))
        rig.startPanel(camera,live)
        rig.portrait(camera,anchor)
        const point=focus.clone().project(camera)
        const film=fromPanel(point,surface,live)
        near(film.x,expected.x)
        near(film.y,expected.y)
        // Transform raw panel pixels through the actual CSS perspective matrix.
        const {transform,width,height}=preview.views[i].style
        const css=new Matrix4().fromArray(transform.slice('matrix3d('.length,-1).split(',').map(Number))
        const pixel=new Vector3((point.x+1)*parseFloat(width)/2,(1-point.y)*parseFloat(height)/2,0).applyMatrix4(css)
        near(pixel.x,fixed.x)
        near(pixel.y,fixed.y)
      })
    }
  }
})

test('camera limits preserve normal angles, do not reflect at large yaw, and stay finite',()=>{
  assert.deepEqual(viewAngles({yaw:-.4,pitch:.1}),{yaw:-.4,pitch:.1})
  let previous=-1
  for(let i=0;i<400;i++) {
    const {yaw,pitch}=viewAngles({yaw:i*.01,pitch:-i*.01})
    assert.ok(yaw>=previous && yaw<.91 && pitch>-.46)
    previous=yaw
  }
})

test('physical seat travel respects the initial off-axis ray without virtual motion limits',()=>{
  const seat:Vec3=[80,32,600]
  const ray=(x:number,y:number)=>({yaw:Math.atan2(x,600),pitch:Math.atan2(y,Math.hypot(x,600))})
  const neutral=ray(-240,-120),now=ray(90,-120)
  const motion={yaw:now.yaw-neutral.yaw,pitch:now.pitch-neutral.pitch}
  const actual=viewerMotion([],seat,1)(viewerAt(seat,motion,neutral))
  near(actual[0],410)
  near(actual[1],32)
  near(actual[2],600)
  const {surfaces,scale}=span({yaw:90})
  const limit=viewerMotion(surfaces,seat,scale)
  const wall=surfaces[1].corners[0][0]
  assert.ok(limit([2000,0,600])[0]<=wall-30*scale+1e-7)
})

test('viewerMotion preserves small movements and limits the shared eye at a side wall',()=>{
  const {surfaces,seat,scale}=span({yaw:90})
  const [x,y,d]=seat
  const move=viewerMotion(surfaces,seat)
  assert.equal(invalidPlane(surfaces,seat,scale),-1)
  assert.deepEqual(move([x+10,y-15,d+30]),[x+10,y-15,d])
  const wall=surfaces[1].corners[0][0]
  const [right,up,z]=move([x+10000,y+5000,d])
  near(z,d)
  near((up-y)/(right-x),.5)
  near(right-x,.8*(wall-x))
  const left=move([x-10000,y,d])
  near(x-left[0],.44*d)
  for(const s of surfaces) {
    assert.ok(setOffAxisProjection(new PerspectiveCamera(),s.corners,[right,up,z]))
    assert.ok(setOffAxisProjection(new PerspectiveCamera(),s.corners,left))
  }
})

test('invalidPlane identifies a grazing or back-facing panel and corners too close to eye depth',()=>{
  const {surfaces,seat,scale}=span({yaw:90})
  const wall=surfaces[1].corners[0][0]
  for(const mm of [31,29,0,-10]) {
    assert.equal(invalidPlane(surfaces,[wall-mm*scale,0,seat[2]],scale),mm>30?-1:1)
  }
  const tip=surfaces[1].corners[1][2]
  assert.equal(invalidPlane(surfaces,[0,0,tip+21*scale],scale),-1)
  assert.equal(invalidPlane(surfaces,[0,0,tip+19*scale],scale),1)
  assert.equal(invalidPlane(surfaces,[0,0,0],scale),0)
})
