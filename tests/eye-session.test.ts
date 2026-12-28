import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cameraGain, defaultCalibration, estimateHeadBearing } from '../src/eye/eye-source.ts'
import { PrimaryViewer, EyePipeline } from '../src/eye/filters.ts'
import { Election } from '../src/session/leader.ts'
import { isFrame, Playback } from '../src/session/session.ts'
import type { EyeSample, Vec3 } from '../src/core/types.ts'

const center: Vec3 = [0,0,500]
const camera = (tMs: number, x=0, confidence=1): EyeSample => ({source:'camera',p:[x,0,400],tMs,confidence})
const fallback = (tMs: number): EyeSample => ({source:'pointer',p:[100,0,500],tMs,confidence:1})

test('camera uses bearing only, with mirror, anchor and quarter-turn correction', () => {
  const a = {x:.5,y:.5,z:0}, b = {x:.6,y:.5,z:0}
  const cal = {...defaultCalibration,hfovDeg:90,autoCenter:false}
  const s = estimateHeadBearing([a,b,a,b,a,b],600,400,cal,0)!
  assert.ok(s.p[2]===500 && Math.abs(s.p[0]+50)<1e-6)
  const rotated = {...cal,rotation:90 as const,cameraAnchorMm:[20,10] as [number,number]}
  const bearing = estimateHeadBearing([a,b,a,b,a,b],600,400,rotated,0)!
  const pipe = new EyePipeline()
  const sample=pipe.sampleBearing(0,[0,0,300],bearing,rotated)
  assert.ok(Math.abs(sample.p[0]-20)<1e-6 && Math.abs(sample.p[1]+20)<1e-6)
  assert.equal(sample.p[2],300)
  assert.equal(estimateHeadBearing([a,a,a,a,a,a],600,400,cal,0),null)
  assert.equal(estimateHeadBearing([a,b,a,b,a,{...b,z:NaN}],600,400,cal,0),null)
})

test('perspective head pivot stays put across yaw, pitch, roll and distance at fixed bearing',()=>{
  const cal={...defaultCalibration,hfovDeg:90,mirror:false}
  for(const distance of [340,500,820]) for(const yaw of [-.9,0,.9]) for(const pitch of [-.4,0,.4]) {
    const roll=.32
    // Rigid, symmetric rings at three heights pivot around their common centroid.
    const points=[-12,0,12].flatMap(h=>[-72,72].map(w=>{
      const x0=w*Math.cos(yaw),z0=-w*Math.sin(yaw)
      const y0=h*Math.cos(pitch)-z0*Math.sin(pitch)
      const dz=h*Math.sin(pitch)+z0*Math.cos(pitch)
      const x=.18*distance+x0*Math.cos(roll)-y0*Math.sin(roll)
      const y=-.1*distance+x0*Math.sin(roll)+y0*Math.cos(roll)
      return {x:.5+.5*x/(distance+dz),y:.5-.5*y/(distance+dz)*4/3,z:.5*dz/distance}
    }))
    const sample=estimateHeadBearing(points,640,480,cal,0)!
    assert.ok(Math.abs(sample.p[0]-90)<.3 && Math.abs(sample.p[1]+50)<.3)
    assert.equal(sample.p[2],500)
  }
})

test('stationary jitter and temporary loss hold position, lateral motion changes only the bearing',()=>{
  const pipe=new EyePipeline()
  const step=(t:number,x:number|null,depth=500)=>pipe.sampleBearing(t,[0,0,depth],
    x===null?null:{source:'camera',p:[x,0,500],confidence:1,tMs:t},defaultCalibration)
  step(0,25)
  for(let t=30;t<=300;t+=30) assert.deepEqual(step(t,25+3*Math.sin(t)).p,center)
  for(let t=330;t<=1500;t+=30) step(t,85)
  const x=step(1530,85).p[0]
  assert.ok(x>139 && x<141)
  const held=step(1750,null)
  assert.deepEqual(step(6250,null).p,held.p)
  assert.deepEqual(step(6450,null,750).p,[held.p[0]*1.5,0,750])
  assert.deepEqual(step(18500,null).p,center)
})

test('camera gain scales smoothed XY travel without resetting the lock or magnifying a camera offset',()=>{
  const pipe=new EyePipeline()
  const cal={...defaultCalibration,autoCenter:false,deadbandDeg:0,cameraAnchorMm:[11,-17] as [number,number]}
  const step=(tMs:number,p:Vec3,gain:number)=>pipe.sampleBearing(tMs,center,
    {source:'camera',p,confidence:1,tMs},{...cal,gain}).p
  const start:Vec3=[30,25,500],moved:Vec3=[70,5,500]
  assert.deepEqual(step(0,start,4),[41,8,500])
  // The raw step is small enough to accept immediately, even at maximum gain.
  assert.ok(step(33,moved,4)[0]>41)
  for(let t=66;t<1800;t+=33) step(t,moved,4)
  for(const [i,gain] of [.5,1,2.5,4].entries()) {
    const [x,y,z]=step(1815+i*33,moved,gain)
    assert.ok(Math.abs(x-(41+40*gain))<.001)
    assert.ok(Math.abs(y-(8-20*gain))<.001)
    assert.equal(z,500)
  }
  for(const value of [undefined,null,NaN,Infinity,0,.4,4.1,'3']) assert.equal(cameraGain(value),2.5)
})

test('gain preserves lock and smooth response during continuous head motion at 30 Hz',()=>{
  const low=new EyePipeline(),strong=new EyePipeline()
  let x=0
  for(let frame=0;frame<90;frame++) {
    const tMs=frame*1000/30
    const input:EyeSample={source:'camera',p:[10+frame*1.9,20+frame*.8,500],tMs,confidence:1}
    const natural=low.sampleBearing(tMs,center,input,{...defaultCalibration,gain:1}).p
    const boosted=strong.sampleBearing(tMs,center,input,defaultCalibration).p
    assert.ok(Math.abs(boosted[0]-2.5*natural[0])<1e-6)
    assert.ok(Math.abs(boosted[1]-2.5*natural[1])<1e-6)
    assert.equal(boosted[2],500)
    if(frame>3) assert.ok(boosted[0]>x)
    x=boosted[0]
  }
})

test('primary viewer rejects isolated jumps, prefers continuity, accepts stable switch', () => {
  const viewer = new PrimaryViewer()
  viewer.select([camera(0)])
  assert.equal(viewer.select([camera(30,300)]),null)
  assert.equal(viewer.select([camera(60,300),camera(60,4,.8)])?.p[0],4)
  for (let t=100;t<=400;t+=100) assert.equal(viewer.select([camera(t,300)]),null)
  assert.equal(viewer.select([camera(500,300)])?.p[0],300)
  assert.equal(viewer.select([camera(520,301,.2)]),null)
})

test('one second freeze, blended fallback, new origin after 15s and no drift in 10 minutes', () => {
  const pipe = new EyePipeline()
  for (let t=0;t<=600000;t+=40)
    assert.deepEqual(pipe.sample(t,center,[camera(t,15)],fallback(t)).p,center)
  assert.equal(pipe.sample(600900,center,[],fallback(600900)).source,'camera')
  assert.ok(pipe.holding)
  const out = pipe.sample(601010,center,[],fallback(601010))
  assert.equal(out.source,'pointer')
  assert.deepEqual(out.p,center)
  assert.equal(pipe.sample(601400,center,[],fallback(601400)).p[0],100)
  pipe.sample(616000,center,[camera(616000,330)],fallback(616000))
  for(let t=616040;t<=616400;t+=40) pipe.sample(t,center,[camera(t,330)],fallback(t))
  assert.deepEqual(pipe.sample(616440,center,[camera(616440,330)],fallback(616440)).p,center)
})

test('visible leader wins, immediate leave and timeout under one second', () => {
  const peers = new Election()
  peers.seen('b',true,0)
  peers.seen('a',true,0)
  assert.equal(peers.leader(50),'a')
  peers.seen('a',false,80)
  assert.equal(peers.leader(90),'b')
  peers.seen('a',true,650)
  peers.leave('b')
  assert.equal(peers.leader(670),'a')
  peers.seen('b',true,1200)
  assert.equal(peers.leader(1400),'b')
})

test('folding changes the reference frame immediately without creating head velocity',()=>{
  const pipe = new EyePipeline()
  pipe.sample(0,center,[],{...fallback(0),p:center})
  const moved: Vec3 = [0,300,400]
  assert.deepEqual(pipe.sample(16,moved,[],{...fallback(16),p:moved}).p,moved)
  assert.deepEqual(pipe.sample(32,moved,[],{...fallback(32),p:moved}).p,moved)
})

test('shared time, extrapolation limit and pause', () => {
  const play = new Playback()
  const f = {eye:center,t:50,paused:false,sceneId:1,topologyRevision:1}
  assert.ok(isFrame(f))
  assert.ok(!isFrame({...f,eye:[0,NaN,0]}))
  play.push(f,1000)
  play.push({...f,t:80,eye:[30,0,500]},1030)
  assert.equal(play.at(1040)?.t,90)
  assert.equal(play.at(1040)?.eye[0],40)
  assert.equal(play.at(1400)?.eye[0],54)
  play.push({...f,paused:true},1500)
  assert.equal(play.at(2000)?.t,50)
})
