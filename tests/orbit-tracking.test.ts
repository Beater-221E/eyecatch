import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { EyeSample } from '../src/core/types.ts'
import { defaultCalibration, estimateHeadBearing } from '../src/eye/eye-source.ts'
import { EyePipeline } from '../src/eye/filters.ts'
import { Tracking } from '../src/eye/tracking.ts'

const rad=Math.PI/180
const natural={...defaultCalibration,gain:1}
function ray(tMs:number,yaw:number,pitch=0):EyeSample {
  const x=500*Math.tan(yaw*rad)
  return {source:'camera',p:[x,Math.hypot(x,500)*Math.tan(pitch*rad),500],confidence:1,tMs}
}
function near(actual:number,expected:number,tolerance=1e-7) {
  assert.ok(Math.abs(actual-expected)<tolerance,`${actual} != ${expected}`)
}

test('off-axis neutral seat measures differences of angles with independent yaw and elevation',()=>{
  for(const gain of [1,2.5,4]) {
    const pipe=new EyePipeline(),cal={...natural,gain}
    const step=(t:number,k:number)=>pipe.sampleAngles(t,ray(t,10+20*k,12-8*k),cal)
    assert.deepEqual(step(0,0),{yaw:0,pitch:0})
    for(let t=30;t<2100;t+=30) step(t,Math.min(1,t/600))
    const {yaw,pitch}=step(2100,1)
    // The desktop orbit owns the travel limit. Even 80° must get through here.
    near(yaw,20*gain*rad)
    near(pitch,-8*gain*rad)
  }
})

test('raw front-camera motion to image left and up becomes positive yaw and pitch exactly once',()=>{
  const pipe=new EyePipeline()
  function step(t:number,x:number,y:number) {
    const a={x:x-.07,y,z:0}, b={x:x+.07,y,z:0}
    const sample=estimateHeadBearing([a,b,a,b,a,b],640,480,natural,t)
    return pipe.sampleAngles(t,sample,natural)
  }
  step(0,.5,.5)
  for(let t=30;t<1800;t+=30) step(t,.44,.45)
  const {yaw,pitch}=step(1800,.44,.45)
  const s=2*Math.tan(natural.hfovDeg*rad/2)
  near(yaw,Math.atan(.06*s))
  near(pitch,Math.atan2(.05*s*.75,Math.hypot(1,.06*s)))
})

test('radial deadband rejects resting jitter and recentres without residual angle from either side',()=>{
  const pipe=new EyePipeline()
  let t=0
  const step=(dx:number,dy:number)=>pipe.sampleAngles(t+=30,ray(t,16+dx,-5+dy),defaultCalibration)
  step(0,0)
  for(const sign of [-1,1]) {
    for(let i=0;i<40;i++) step(sign*5,sign*3)
    near(step(sign*5,sign*3).yaw,sign*5*rad*defaultCalibration.gain,1e-5)
    for(let i=0;i<70;i++) step(.3*Math.sin(i),.3*Math.cos(i))
    const rest=step(0,0)
    near(rest.yaw,0)
    near(rest.pitch,0)
  }
})

test('tracking holds the painted pose and blends the first recovered frame across short and long gaps',()=>{
  for(const gap of [180,240,1200]) {
    const pipe=new EyePipeline()
    const step=(t:number,yaw?:number)=>pipe.sampleAngles(t,yaw===undefined?null:ray(t,yaw),natural)
    step(0,0)
    for(let t=30;t<=1200;t+=30) step(t,5)
    const held=step(1360)
    assert.ok(pipe.tracking && pipe.holding)
    near(held.yaw,5*rad,1e-5)
    for(let t=1370;t<1200+gap;t+=20) assert.deepEqual(step(t),held)
    const resume=1200+gap
    assert.deepEqual(step(resume,-3),held)
    assert.ok(pipe.tracking && !pipe.holding)
    const midway=step(resume+90,-3)
    assert.ok(midway.yaw<held.yaw && midway.yaw>-3*rad)
    near(step(resume+180,-3).yaw,-3*rad)
  }
})

test('a paused render clock resumes from the last angle, but a long camera loss establishes a new neutral seat',()=>{
  const pipe=new EyePipeline()
  const step=(t:number,yaw?:number)=>pipe.sampleAngles(t,yaw===undefined?null:ray(t,yaw),natural)
  step(0,0)
  for(let t=30;t<=900;t+=30) step(t,6)
  const before=step(930,6)
  assert.deepEqual(step(2200,-4),before)
  for(let t=2230;t<=2500;t+=30) step(t,-4)
  near(step(2530,-4).yaw,-4*rad)
  step(18000)
  assert.equal(pipe.tracking,false)
  step(18030,21)
  for(let t=18060;t<=18330;t+=30) step(t,21)
  near(step(18360,21).yaw,0)
  assert.ok(pipe.tracking && !pipe.holding)
})

test('camera capture timestamps drive smooth motion between 30 Hz samples at 120 Hz',()=>{
  const pipe=new EyePipeline(),cal={...natural,deadbandDeg:0}
  let previous=0
  for(let frame=0;frame<240;frame++) {
    const t=frame*1000/120
    const input=frame%4===0?ray(t,5+t*.01):null
    const {yaw}=pipe.sampleAngles(t+20,input,cal)
    if(frame>=120) {
      assert.ok(yaw>previous)
      near(yaw-previous,10*rad/120,.0007)
    }
    previous=yaw
  }
})

test('desktop camera status reflects waiting, holding and recenter without opening a camera',()=>{
  const document=Object.getOwnPropertyDescriptor(globalThis,'document')
  const matchMedia=Object.getOwnPropertyDescriptor(globalThis,'matchMedia')
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({})}})
  Object.defineProperty(globalThis,'matchMedia',{configurable:true,value:()=>({matches:true})})
  try {
    const tracking=new Tracking(new EventTarget() as HTMLCanvasElement,natural)
    let sample:EyeSample|null=ray(0,12)
    tracking.camera.poll=()=>sample
    assert.deepEqual(tracking.angles(0),{yaw:0,pitch:0})
    tracking.mode='camera'
    tracking.camera.onReady()
    assert.match(tracking.status,/等待人脸/)
    tracking.angles(0)
    assert.equal(tracking.status,'')
    for(let t=30;t<=900;t+=30) {
      sample=ray(t,18)
      tracking.angles(t)
    }
    sample=null
    assert.ok(tracking.angles(1100).yaw>0)
    assert.match(tracking.status,/保持视点/)
    tracking.reset()
    assert.match(tracking.status,/等待人脸/)
    for(let t=1130;t<=1520;t+=30) {
      sample=ray(t,18)
      tracking.angles(t)
    }
    near(tracking.angles(1530).yaw,0)
    assert.equal(tracking.status,'')
  } finally {
    for(const [key,descriptor] of Object.entries({document,matchMedia})) {
      if(descriptor) Object.defineProperty(globalThis,key,descriptor)
      else Reflect.deleteProperty(globalThis,key)
    }
  }
})
