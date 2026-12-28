import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera,Vector3 } from 'three'
import { setOffAxisProjection } from '../src/core/offAxis.ts'
import type { Vec3 } from '../src/core/types.ts'
import {
  actorPlacement,desktopLayout,physicalLayout,placedScreens,positionKey,renderScale,savedPositions,savedTuning,surfacePoint
} from '../src/desktop/layout.ts'
const main={id:'1',x:0,y:0,w:2880,h:1800,primary:true}
const right={id:'2',x:2880,y:0,w:1600,h:2560,primary:false}
const measured=[main,right].map(s=>({...s,diagonalMm:24*25.4}))
function near(actual:number,expected:number) {
  assert.ok(Math.abs(actual-expected)<1e-7,`${actual} != ${expected}`)
}
function nearPoint(actual:Vec3,expected:Vec3) {
  actual.forEach((n,i)=>near(n,expected[i]))
}

test('span on landscape + portrait aligns the shared edge while keeping the focal point on the primary',()=>{
  const {topology,bounds,anchor}=desktopLayout([main,right],'span','')
  assert.deepEqual(bounds,{x:0,y:0,w:4480,h:2560})
  assert.equal(anchor,main)
  const [a,b]=topology.surfaces
  assert.deepEqual(a.viewport,{x:0,y:760,w:2880,h:1800})
  assert.deepEqual(b.viewport,{x:2880,y:0,w:1600,h:2560})
  assert.deepEqual(a.corners[3],b.corners[2])
  assert.equal(a.corners[0][0],-a.corners[1][0])
  assert.equal(a.corners[0][1],-a.corners[2][1])
  assert.equal(desktopLayout([main,right],'span','2').anchor,right)
})

test('negative origins, mirrored framing, single screen and unplug fallback',()=>{
  const left={...right,x:-1600,y:-480}
  const span=desktopLayout([main,left],'span','2')
  assert.deepEqual(span.bounds,{x:-1600,y:-480,w:4480,h:2560})
  assert.deepEqual(span.topology.surfaces[0].viewport,{x:1600,y:280,w:2880,h:1800})
  const each=desktopLayout([main,left],'each','2')
  for(const {corners:c} of each.topology.surfaces) {
    assert.equal(c[0][0],-c[1][0])
    assert.equal(c[0][1],-c[2][1])
  }
  assert.deepEqual(desktopLayout([main,left],'single','2').bounds,{x:-1600,y:-480,w:1600,h:2560})
  assert.equal(desktopLayout([main],'single','2').anchor,main)
})
test('wallpaper scales its backing store to the pixel budget and WebGL limits',()=>{
  assert.equal(renderScale(4480,2560,'native',8192),1)
  assert.equal(renderScale(16384,4096,'native',8192),.5)
  for(const [quality,pixels] of [['balanced',7500000],['low',3000000]] as const) {
    const scale=renderScale(4480,2560,quality,8192)
    assert.ok(Math.abs(4480*2560*scale*scale-pixels)<1)
  }
})
test('actor placement is per-display in each mode and joins exactly at a shared edge in span',()=>{
  const screens=[main,right]
  const each=desktopLayout(screens,'each','2')
  const [a,b]=each.topology.surfaces
  assert.deepEqual(actorPlacement(a),{x:0,y:0})
  assert.deepEqual(actorPlacement(b),{x:0,y:0})
  const side=actorPlacement(b,{x:-10,y:25})
  assert.ok(Math.abs(side.x+22)<.001 && Math.abs(side.y-88)<.001)
  const [left,portrait]=desktopLayout(screens,'span','').topology.surfaces
  const to=actorPlacement(portrait)
  assert.ok(to.x>left.corners[1][0] && to.y<0)
  const seam=actorPlacement(left,{x:50,y:0})
  const adjacent=actorPlacement(portrait,{x:-50,y:100*(right.h-main.h)/(2*right.h)})
  assert.ok(Math.abs(adjacent.x-seam.x)<.001 && Math.abs(adjacent.y-seam.y)<.001)
  assert.notEqual(positionKey('each','2'),positionKey('span','2'))
})

test('saved offsets discard invalid input without discarding valid detached screens',()=>{
  assert.deepEqual(savedPositions(null),{})
  assert.deepEqual(savedPositions({a:{x:99,y:3},b:{x:-10,y:20},c:{x:3},d:{x:NaN,y:3}}),{b:{x:-10,y:20}})
})

test('different PPI changes only the spanning plane while preserving pixel viewports and framing',()=>{
  const {topology,bounds,fit}=desktopLayout(measured,'span','1')
  const raw=desktopLayout([main,right],'span','1')
  assert.deepEqual(bounds,raw.bounds)
  assert.deepEqual(fit,raw.fit)
  const [a,b]=topology.surfaces
  assert.deepEqual(a,raw.topology.surfaces[0])
  assert.deepEqual(b.viewport,raw.topology.surfaces[1].viewport)
  assert.deepEqual(a.corners[3],b.corners[2])
  near(b.corners[1][0]-b.corners[0][0],280)
  near(b.corners[2][1]-b.corners[0][1],448)
  const seam=actorPlacement(a,{x:50,y:0})
  const other=actorPlacement(b,{x:-50,y:18.75})
  near(other.x,seam.x)
  near(other.y,seam.y)
  const portrait=desktopLayout(measured,'span','2')
  assert.deepEqual(portrait.topology.surfaces[1].corners,portrait.fit.surfaces[0].corners)
  for(const mode of ['each','single'] as const) {
    const calibrated=desktopLayout(measured,mode,'2',{'2':{diagonalMm:800,offsetMm:-65}})
    assert.deepEqual(calibrated.topology,desktopLayout([main,right],mode,'2').topology)
  }
})

test('a 3D object crossing the seam keeps the same physical projection at different eyes and depths',()=>{
  const {surfaces}=desktopLayout(measured,'span','').topology
  const mm=physicalLayout(measured)
  const camera=new PerspectiveCamera()
  // The two screens have the same diagonal and are rotated by 90 degrees.
  const pitch=24*25.4/Math.hypot(448,280)
  for(const eye of [[0,0,500],[-42,25,500],[63,-15,450]] as const) {
    for(const z of [-60,0,55]) {
      for(const [i,s] of surfaces.entries()) {
        const point=new Vector3(i===0?174:274,25,z)
        assert.ok(setOffAxisProjection(camera,s.corners,eye))
        const ndc=point.clone().project(camera)
        assert.ok(Math.abs(ndc.x)<=1 && Math.abs(ndc.y)<=1)
        const ratio=eye[2]/(eye[2]-z)
        const x=eye[0]+(point.x-eye[0])*ratio
        const y=eye[1]+(point.y-eye[1])*ratio
        near(mm[i].x+(1+ndc.x)*mm[i].w/2,(224+x)*pitch)
        near(mm[i].y+(1-ndc.y)*mm[i].h/2,(140-y)*pitch)
      }
    }
  }
})

test('physical placement follows neighbouring edges across negative origins and stacked screens',()=>{
  const left={...measured[1],x:-1600,y:-380}
  const far={...left,id:'3',x:-3200,diagonalMm:18*25.4}
  const above={...measured[1],id:'4',x:1280,y:-2560}
  const screens=[far,above,left,measured[0]]
  const [f,u,l,m]=physicalLayout(screens)
  assert.deepEqual([f.id,u.id,l.id,m.id],['3','4','2','1'])
  near(f.x+f.w,l.x)
  near(f.y,l.y)
  near(l.x+l.w,m.x)
  near(l.y+l.h/2,m.y+m.h/2)
  near(u.x+u.w,m.x+m.w)
  near(u.y+u.h,m.y)
  const [f2,,l2,m2]=physicalLayout(screens,{'1':{offsetMm:50},'2':{offsetMm:-31}})
  near(f2.y,f.y)
  near(l2.y,l.y-31)
  near(m2.y,m.y)
  const [bottom,origin]=physicalLayout([{...left,y:main.h-left.h},measured[0]])
  near(bottom.y+bottom.h,origin.y+origin.h)
  assert.deepEqual(physicalLayout([]),[])
})

test('manual size overrides EDID, missing measurements use relative DPI or equal pitch',()=>{
  const screens=[{...measured[0],dpiScale:2},{...right,diagonalMm:NaN,dpiScale:1.25}]
  const [a,b]=physicalLayout(screens)
  near(Math.hypot(a.w,a.h),24*25.4)
  near(b.w/right.w,a.w/main.w*2/1.25)
  const [custom,side]=physicalLayout(screens,{'1':{diagonalMm:360},'2':{diagonalMm:630}})
  near(Math.hypot(custom.w,custom.h),360)
  near(Math.hypot(side.w,side.h),630)
  const [unknown,reference]=physicalLayout([main,measured[1]])
  near(unknown.w/main.w,reference.w/right.w)
  const [x,y]=physicalLayout([{...main,dpiScale:2},{...right,dpiScale:1}])
  near(x.w/main.w,25.4/192)
  near(y.w/right.w,25.4/96)
})

test('saved screen tuning validates each field independently, in millimetres',()=>{
  assert.deepEqual(savedTuning(null),{})
  assert.deepEqual(savedTuning([]),{})
  const valid={a:{diagonalMm:4*25.4,offsetMm:-500},b:{diagonalMm:120*25.4,offsetMm:500}}
  assert.deepEqual(savedTuning({
    ...valid,c:{diagonalMm:90,offsetMm:0},d:{diagonalMm:450,offsetMm:501},
    e:{diagonalMm:3100,offsetMm:-501},f:{diagonalMm:'480',offsetMm:NaN},g:null,h:[]
  }),{...valid,c:{offsetMm:0},d:{diagonalMm:450}})
})

test('saved screen poses accept bounded mm and degrees and discard non-numeric or excessive entries',()=>{
  const limits={xMm:2000,zMm:-2000,yaw:90,pitch:-90,roll:90,offsetMm:500}
  assert.deepEqual(savedTuning({
    a:limits,b:{xMm:2001,zMm:-2001,yaw:-91,pitch:90.1,roll:Infinity},
    c:{xMm:NaN,zMm:'20',yaw:-90,pitch:0,roll:-15.3,offsetMm:501}
  }),{a:limits,c:{yaw:-90,pitch:0,roll:-15.3}})
})

test('right and left displays fold around their inside edge and leave the flat drag map intact',()=>{
  const [m,r]=physicalLayout(measured)
  const pose={xMm:13,offsetMm:17,zMm:-35,yaw:30}
  const tuning={'1':{...pose,pitch:13,roll:-11},'2':pose}
  const [fixed,side]=placedScreens(measured,tuning)
  assert.deepEqual(fixed,placedScreens(measured)[0])
  nearPoint(fixed.pivot,[0,0,0])
  nearPoint(surfacePoint(fixed),[0,0,0])
  assert.deepEqual(physicalLayout(measured,tuning),physicalLayout(measured,{'2':{offsetMm:17}}))
  const x=m.w/2+13,top=m.h/2-17
  nearPoint(side.pivot,[x,top-r.h/2,-35])
  nearPoint(side.corners[2],[x,top,-35])
  nearPoint(side.corners[0],[x,top-r.h,-35])
  nearPoint(side.corners[3],[x+r.w*Math.cos(Math.PI/6),top,-35+r.w/2])
  const left={...measured[1],x:-right.w}
  const [other]=placedScreens([left,measured[0]],{'2':{yaw:-90}})
  nearPoint(other.pivot,[-m.w/2,(m.h-r.h)/2,0])
  nearPoint(other.corners[3],[-m.w/2,m.h/2,0])
  nearPoint(other.corners[2],[-m.w/2,m.h/2,r.w])
  assert.deepEqual(placedScreens([]),[])
})

test('stacked screens hinge along the adjacent horizontal edge and positive roll is clockwise',()=>{
  const [m,r]=physicalLayout(measured)
  const above={...measured[1],x:0,y:-right.h}
  const below={...measured[1],x:0,y:main.h,id:'3'}
  const [top,bottom]=placedScreens([above,below,measured[0]],{'2':{pitch:90},'3':{pitch:-90}})
  nearPoint(top.pivot,[(r.w-m.w)/2,m.h/2,0])
  nearPoint(top.corners[0],[-m.w/2,m.h/2,0])
  nearPoint(top.corners[2],[-m.w/2,m.h/2,r.h])
  nearPoint(bottom.pivot,[(r.w-m.w)/2,-m.h/2,0])
  nearPoint(bottom.corners[2],[-m.w/2,-m.h/2,0])
  nearPoint(bottom.corners[0],[-m.w/2,-m.h/2,r.h])
  const rolled=placedScreens(measured,{'2':{roll:90}})[1]
  nearPoint(surfacePoint(rolled,{x:-50,y:0}),rolled.pivot)
  nearPoint(surfacePoint(rolled,{x:50,y:0}),[rolled.pivot[0],rolled.pivot[1]-r.w,0])
  nearPoint(rolled.corners[2],[rolled.pivot[0]+r.h/2,rolled.pivot[1],0])
})

test('a child inherits the folded hinge and relative angle, excluding per-screen translation',()=>{
  const far={...measured[1],id:'3',x:right.x+right.w}
  const screens=[far,measured[0],measured[1]]
  const [f,,parent]=placedScreens(screens,{'2':{yaw:30},'3':{yaw:-30}})
  assert.equal(f.id,'3')
  nearPoint(f.pivot,surfacePoint(parent,{x:50,y:0}))
  nearPoint(f.corners[0],parent.corners[1])
  nearPoint(f.corners[2],parent.corners[3])
  const width=physicalLayout(screens)[0].w
  nearPoint(surfacePoint(f,{x:50,y:0}),[f.pivot[0]+width,f.pivot[1],f.pivot[2]])
  const [same]=placedScreens(screens,{'2':{yaw:30,xMm:15,offsetMm:17,zMm:35},'3':{yaw:-30}})
  assert.deepEqual(same,f)
})

test('all three rotations preserve physical dimensions, local coordinates and primary world scale',()=>{
  const tuning={'2':{yaw:26,pitch:-18,roll:12,xMm:-42,zMm:30,offsetMm:14,diagonalMm:27*25.4}}
  const [m,r]=physicalLayout(measured,tuning)
  const [,placed]=placedScreens(measured,tuning)
  const {topology,scale,anchor}=desktopLayout(measured,'span','2',tuning)
  assert.equal(anchor,measured[0])
  near(scale,448/m.w)
  const side=topology.surfaces[1]
  const [a,b,c]=side.corners.map(p=>new Vector3(...p))
  near(a.distanceTo(b),r.w*scale)
  near(a.distanceTo(c),r.h*scale)
  for(const [i,p] of placed.corners.entries()) {
    nearPoint(side.corners[i],new Vector3(...p).multiplyScalar(scale).toArray())
    nearPoint(surfacePoint(side,{x:i%2?50:-50,y:i<2?-50:50}),side.corners[i])
  }
  const point={x:-25,y:15}
  const p=surfacePoint(side,point)
  nearPoint(p,a.clone().lerp(b,.25).add(c.sub(a).multiplyScalar(.65)).toArray())
  assert.deepEqual(actorPlacement(side,point),{x:p[0],y:p[1]})
  near(desktopLayout(measured,'each','2',tuning).scale,448/m.w)
  near(desktopLayout(measured,'single','2',tuning).scale,220/r.w)
  assert.deepEqual(desktopLayout(measured,'span','2').topology,desktopLayout(measured,'span','1').topology)
})

test('the same 3D points at the folded seam project to matching physical heights for moving eyes',()=>{
  const {topology}=desktopLayout(measured,'span','',{'2':{yaw:42}})
  const mm=physicalLayout(measured)
  const camera=new PerspectiveCamera()
  for(const eye of [[0,0,500],[65,-33,500],[-75,10,450]] as const) {
    for(const y of [-50,-25,0,25,50]) {
      const seam=surfacePoint(topology.surfaces[0],{x:50,y})
      for(const [i,surface] of topology.surfaces.entries()) {
        assert.ok(setOffAxisProjection(camera,surface.corners,eye))
        const ndc=new Vector3(...seam).project(camera)
        near(ndc.x,i===0?1:-1)
        near((1-ndc.y)*mm[i].h/2,(.5-y/100)*mm[0].h)
      }
    }
  }
})
