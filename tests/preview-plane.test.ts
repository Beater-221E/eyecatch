import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PerspectiveCamera,Vector3} from 'three'
import {setOffAxisProjection} from '../src/core/offAxis.ts'
import {placedScreens,surfacePoint} from '../src/desktop/layout.ts'
import {previewPlane} from '../src/desktop/preview-plane.ts'
import {savedViewer,viewerPoint} from '../src/desktop/viewer.ts'

const screens=[
  {id:'main',x:0,y:0,w:2880,h:1800,diagonalMm:356.265,primary:true},
  {id:'side',x:2880,y:0,w:1600,h:2560,diagonalMm:405.66,primary:false}
]
function near(x:number,y:number){assert.ok(Math.abs(x-y)<1e-7)}

test('off-axis pixels on tilted screens and the inverse drag map agree at the calibrated seat',()=>{
  const eye=viewerPoint({distanceMm:580,xMm:114,yMm:-46})
  for(const yaw of [0,28,65,89]) {
    const panels=placedScreens(screens,{side:{yaw,pitch:-7,roll:6,zMm:22,xMm:8}})
    const {views}=previewPlane(panels,eye,570,333)
    const view=views[1]
    const camera=new PerspectiveCamera()
    assert.ok(setOffAxisProjection(camera,panels[1].corners,eye))
    for(const u of [0,.25,.5,1]) for(const v of [0,.4,1]) {
      const cursor=view.point(u,v)
      const local=view.local(cursor.x,cursor.y)
      near(local.x,u)
      near(local.y,v)
      const point=surfacePoint(panels[1],{x:(u-.5)*100,y:(.5-v)*100})
      const ndc=new Vector3(...point).project(camera)
      near(ndc.x,2*u-1)
      near(ndc.y,1-2*v)
      // Extend the primary panel along the very same ray.
      assert.ok(setOffAxisProjection(camera,panels[0].corners,eye))
      const primary=new Vector3(...point).project(camera)
      const reference=views[0].point((1+primary.x)/2,(1-primary.y)/2)
      near(reference.x,cursor.x)
      near(reference.y,cursor.y)
      assert.ok(setOffAxisProjection(camera,panels[1].corners,eye))
    }
  }
})

test('reject invalid viewer fields independently, keeping usable calibration',()=>{
  assert.deepEqual(savedViewer(null),{xMm:0,yMm:0,distanceMm:600})
  assert.deepEqual(savedViewer({distanceMm:0,xMm:45,yMm:Infinity}),{distanceMm:600,xMm:45,yMm:0})
})

test('a gap clips the percentage control but preserves the drag path in mm',()=>{
  const panels=placedScreens(screens,{side:{xMm:30}})
  const view=previewPlane(panels,[0,0,600],517,344)
  const seam=panels[0].corners[1][0]
  const at=(delta:number,previous:number)=>{
    const p=view.pixel({x:seam+delta,y:0})
    const result=view.drag(p.x,p.y,previous)
    near(result.flat.x,seam+delta)
    near(result.flat.y,0)
    return result
  }
  const before=at(14.99,0),after=at(15.01,0)
  assert.equal(before.index,0)
  assert.equal(before.point.x,50)
  assert.equal(after.index,1)
  assert.equal(after.point.x,-50)
  near(after.flat.x-before.flat.x,.02)
  for(const previous of [0,1]) assert.equal(at(15,previous).index,previous)
  // A fresh pointerdown must use the saved flat point, including in a gap.
  const pickup=view.pixel(after.flat),resume=view.drag(pickup.x+4,pickup.y-7,after.index)
  const cursor=view.pixel(resume.flat)
  near(cursor.x,pickup.x+4)
  near(cursor.y,pickup.y-7)
})

test('a one-pixel move below a short screen does not jump to the tall screen edge',()=>{
  const view=previewPlane(placedScreens(screens),[0,0,600],517,344)
  const a=view.drag(230,260,0),b=view.drag(231,260,a.index)
  assert.equal(a.index,0)
  assert.equal(b.index,1)
  near(view.pixel(b.flat).x-view.pixel(a.flat).x,1)
  near(a.flat.y,b.flat.y)
  for(const [x,y] of [[-500,-500],[1500,1500]]) {
    const corner=view.pixel(view.drag(x,y,0).flat)
    near(corner.x,x<0?0:view.width)
    near(corner.y,y<0?0:view.height)
  }
})

test('overlap between tilted panels keeps the previous display despite inverse roundoff',()=>{
  const panels=placedScreens(screens,{side:{xMm:-45,zMm:40,yaw:14,roll:10}})
  const {drag,pixel,views}=previewPlane(panels,[0,0,600],517,344)
  for(let x=128;x<=140;x+=.25) {
    const p=pixel({x,y:-12})
    for(const [index,view] of views.entries()) {
      const uv=view.local(p.x,p.y)
      assert.ok(uv.x>0 && uv.x<1 && uv.y>0 && uv.y<1)
      const result=drag(p.x,p.y,index)
      assert.equal(result.index,index)
      near(result.flat.x,x)
      near(result.flat.y,-12)
    }
  }
})

test('focused preview frames the calibrated quadrilateral and retains the same world anchor',()=>{
  const panels=placedScreens(screens,{side:{yaw:34,pitch:5,offsetMm:14,zMm:8}})
  const eye=viewerPoint({xMm:45,yMm:-9,distanceMm:670})
  const overview=previewPlane(panels,eye,590,340)
  const zoom=previewPlane(panels,eye,760,440,1)
  const {point}=zoom.views[1],corners=[point(0,0),point(1,0),point(1,1),point(0,1)]
  near(Math.min(...corners.map(p=>p.x)),0)
  near(Math.min(...corners.map(p=>p.y)),0)
  near(Math.max(...corners.map(p=>p.x)),zoom.width)
  near(Math.max(...corners.map(p=>p.y)),zoom.height)
  assert.ok(Math.abs(corners[0].y-corners[1].y)>1)
  const anchor=overview.views[1].point(.63,.38)
  const saved=overview.drag(anchor.x,anchor.y,0)
  const cursor=zoom.pixel(saved.flat)
  near(cursor.x,point(.63,.38).x)
  near(cursor.y,point(.63,.38).y)
  const [x,y,z]=surfacePoint(panels[1],{x:13,y:12})
  near(saved.flat.x,eye[0]+(x-eye[0])*eye[2]/(eye[2]-z))
  near(saved.flat.y,eye[1]+(y-eye[1])*eye[2]/(eye[2]-z))
  const result=zoom.drag(cursor.x,cursor.y,1)
  assert.deepEqual(result.point,{x:13,y:12})
  near(result.flat.x,saved.flat.x)
  near(result.flat.y,saved.flat.y)
  // The origin can be on the adjacent monitor when grabbing a visible shoulder.
  const main=zoom.pixel({x:0,y:0})
  const hidden=zoom.drag(main.x,main.y,1)
  assert.equal(hidden.index,0)
  near(hidden.flat.x,0)
  near(hidden.flat.y,0)
})

test('home returns to the calibrated sightline even while zoomed into a different tilted monitor',()=>{
  const panels=placedScreens(screens,{side:{yaw:19,roll:4}})
  for(const zoom of [undefined,0,1]) {
    const {home}=previewPlane(panels,[94,-33,620],960,540,zoom)
    const target=home()
    assert.equal(target.index,0)
    near(target.flat.x,94)
    near(target.flat.y,-33)
  }
  const {home}=previewPlane(panels,[203,0,580],580,540,0)
  const target=home()
  assert.equal(target.index,1)
  near(target.flat.x,203)
  near(target.flat.y,0)
})
test('an off-screen sightline lands at the nearest visible edge',()=>{
  const panels=placedScreens(screens,{side:{xMm:60}})
  const {home}=previewPlane(panels,[166,0,620],490,560)
  const target=home()
  assert.equal(target.index,0)
  near(target.point.x,50)
  near(target.flat.x,panels[0].corners[1][0])
})
