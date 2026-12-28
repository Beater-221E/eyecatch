import {test} from 'node:test'
import assert from 'node:assert/strict'
import {MediaPipeEye} from '../src/eye/mediapipe-eye.ts'
import {defaultCalibration} from '../src/eye/eye-source.ts'

for(const callbacks of [true,false]) test('camera reduces inference when still and resumes on movement or reset · '+(callbacks?'video':'poll'),async()=>{
  let sendFrame:(time:number,frame:unknown)=>void
  let captures=0,closed=0,x=.45
  const video={videoWidth:640,videoHeight:480,readyState:4,currentTime:0,play:async()=>{},
    requestVideoFrameCallback:callbacks?(cb:typeof sendFrame)=>{sendFrame=cb;return 1}:undefined,
    cancelVideoFrameCallback:()=>{}}
  const track={stop:()=>closed++}
  const stream={getTracks:()=>[track],getVideoTracks:()=>[track]}
  class FakeWorker {
    onmessage!:(event:unknown)=>void
    terminate(){}
    postMessage(msg:{time:number,init?:boolean}) {
      const a={x,y:.5,z:0},b={...a,x:x+.1}
      this.onmessage({data:msg.init?{ready:true}:{time:msg.time,points:[a,b,a,b,a,b]}})
    }
  }
  const mocks={document:{createElement:()=>video},Worker:FakeWorker,
    navigator:{mediaDevices:{getUserMedia:async()=>stream}},createImageBitmap:async()=>{captures++;return {close(){}}}}
  const properties=Object.getOwnPropertyDescriptors(globalThis)
  for(const [key,value] of Object.entries(mocks)) Object.defineProperty(globalThis,key,{value,configurable:true})
  try {
    const camera=new MediaPipeEye()
    camera.adaptive=true
    await camera.start(defaultCalibration)
    let n=0
    async function frames(count:number) {
      const before=captures
      while(count-->0) {
        const time=++n*1000/30
        video.currentTime=time/1000
        if(callbacks) sendFrame(time,{captureTime:time,mediaTime:video.currentTime})
        camera.poll(time)
        await new Promise<void>(r=>setImmediate(r))
      }
      return captures-before
    }
    assert.equal(await frames(30),30)
    await frames(30)
    assert.equal(await frames(30),15)
    x+=.05
    assert.ok(await frames(30)>=29)
    await frames(30)
    assert.equal(await frames(30),15)
    camera.setCalibration(defaultCalibration)
    assert.equal(await frames(30),30)
    camera.stop()
    assert.equal(closed,1)
  } finally {
    for(const key in mocks) {
      const old=Object.getOwnPropertyDescriptor(properties,key)?.value
      if(old) Object.defineProperty(globalThis,key,old)
      else Reflect.deleteProperty(globalThis,key)
    }
  }
})
