import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { EyeSample, Vec3 } from '../src/core/types.ts'
import { EyePipeline } from '../src/eye/filters.ts'

const center: Vec3 = [0,0,500]
const rms = (a: number[]) => Math.sqrt(a.reduce((sum,x)=>sum+x*x,0)/a.length)

/** Camera timestamps are independent of both the display clock and delivery jitter. */
function replay(hz: number, fps: number, pose: (t: number,i: number) => Vec3,
                delays = [16], smoothing = .6) {
  const pipe = new EyePipeline()
  pipe.smoothing = smoothing
  let next = 0
  return Array.from({length:fps*3},(_,frame)=>{
    const now = frame*1000/fps, tMs = next*1000/hz
    const input: EyeSample[] = []
    if (tMs + delays[next % delays.length] <= now + 1e-6)
      input.push({source:'camera',p:pose(tMs,next++),confidence:1,tMs})
    const [x,y,z] = pipe.sample(now,center,input,{source:'pointer',p:center,confidence:1,tMs:now}).p
    return {now,x,y,z}
  })
}

test('100 mm/s camera pan moves continuously at 60 and 120 Hz with limited lag',()=>{
  for (const [hz,fps] of [[15,120],[20,60],[24,60],[30,120]]) {
    for (const delays of [[16],[38,42,50,33,40,31]]) {
      const frames = replay(hz,fps,t=>[t/10,0,500],delays).slice(fps,2*fps)
      const steps = frames.slice(1).map((p,i)=>p.x-frames[i].x)
      assert.ok(steps.every(dx=>dx>0))
      assert.ok(rms(steps.map(dx=>dx-100/fps))<.25)
      assert.ok(frames.every(p=>p.now-10*p.x<95))
    }
  }
})

test('depth jitter stays isolated from XY and higher smoothing reduces idle noise',()=>{
  const resting = (smoothing: number) => replay(24,60,(_,i)=>
    [1.2*Math.sin(i*2.4),0,500+6*Math.sin(i*2.1)],[16],smoothing).slice(60)
  const normal = resting(.6)
  assert.ok(rms(normal.map(p=>p.x))<.35)
  assert.ok(rms(normal.map(p=>p.z-500))<1.1)
  assert.ok(rms(resting(.9).map(p=>p.x)) < rms(resting(.1).map(p=>p.x)))
  const pan = (noise: number)=>replay(24,60,(t,i)=>[t/12,0,500+noise*Math.sin(i*2.1)])
  assert.deepEqual(pan(10).map(p=>p.x),pan(0).map(p=>p.x))
})

test('a fast stop settles without a large recoil and lost tracking holds the rendered pose',()=>{
  const frames = replay(24,60,t=>[Math.min(t,1200)*.35,0,500],[23,16,29,18,19,18])
  assert.ok(Math.max(...frames.map(p=>p.x))<425)
  assert.ok(frames.filter(p=>p.now>=1600).every(p=>Math.abs(p.x-420)<.1))
  const pipe = new EyePipeline()
  function step(tMs: number, visible: boolean) {
    const fallback: EyeSample = {p:center,source:'pointer',confidence:1,tMs}
    return pipe.sample(tMs,center,visible?[{...fallback,source:'camera',p:[tMs/5,0,500]}]:[],fallback)
  }
  for (let t=0;t<=800;t+=40) step(t,true)
  for (let t=816;t<960;t+=16) step(t,false)
  const hold = step(960,false)
  assert.ok(pipe.holding)
  assert.deepEqual(step(1200,false).p,hold.p)
  assert.deepEqual(step(1600,false).p,hold.p)
})

test('throttled paints and foreground recovery do not restart the same transition indefinitely',()=>{
  const pipe = new EyePipeline()
  const step = (now: number,x: number) => pipe.sample(now,center,[
    {source:'camera',p:[x,0,500],confidence:1,tMs:now-20}
  ],{source:'pointer',p:center,confidence:1,tMs:now})
  step(20,0)
  assert.equal(step(1020,12).p[0],12)
  assert.equal(step(2020,24).p[0],24)
  const resumed = step(2060,26)
  assert.ok(resumed.p[0]>24 && resumed.p[0]<27)
  assert.equal(resumed.source,'camera')
})
