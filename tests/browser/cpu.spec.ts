import {test,expect} from '@playwright/test'
import {existsSync} from 'node:fs'

test.use({serviceWorkers:'block'})
test('desktop CPU sample on a repeatable pair of displays',async({page})=>{
  test.skip(!process.env.EYECATCH_BENCHMARK || !existsSync('.local/hbs-v6.glb'))
  test.setTimeout(100000)
  await page.route('**/fixture/hbs-v6.glb',r=>r.fulfill({path:'.local/hbs-v6.glb'}))
  await page.addInitScript(()=>{
    const browser=window as Window & {chrome?:{webview?:unknown}}
    browser.chrome??={}
    const listeners=new Map<string,(e:unknown)=>void>()
    const send=(data:unknown)=>listeners.get('message')?.({data})
    Object.assign(window,{command:(key:string,value:unknown)=>send({type:'change',key,value})})
    let frames=0
    Object.assign(window,{callbackCount:()=>frames})
    const raf=window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame=fn=>raf(t=>{frames++;fn(t)})
    browser.chrome.webview={
      addEventListener(kind:string,fn:(e:unknown)=>void){listeners.set(kind,fn)},releaseBuffer(){},
      async postMessage(e:{type:string,serial:string}) {
        if(e.type==='ready') queueMicrotask(()=>send({type:'host',displays:[
          {id:'a',x:0,y:0,w:960,h:600,hz:120,primary:true},{id:'b',x:-600,y:0,w:600,h:960,hz:120}
        ],opened:false,active:true,blocked:false,paused:false,problem:'',startup:false,hbs:true,vrm:false}))
        if(e.type==='model'){
          const bytes=await (await fetch('/fixture/hbs-v6.glb')).arrayBuffer()
          listeners.get('sharedbufferreceived')?.({getBuffer:()=>bytes,additionalData:{serial:e.serial}})
        }
        if(e.type==='drawn') sessionStorage.loaded='1'
      }
    }
  })
  await page.goto('/wallpaper.html')
  await expect.poll(()=>page.evaluate(()=>sessionStorage.loaded),{timeout:30000}).toBe('1')
  const session=await page.context().newCDPSession(page)
  await session.send('Performance.enable')
  async function sample(){
    const count=await page.evaluate(()=>(window as any).callbackCount())
    const {metrics}=await session.send('Performance.getMetrics')
    const metric=(name:string)=>metrics.find(m=>m.name===name)!.value
    return {count,cpu:metric('TaskDuration'),time:metric('Timestamp'),heap:metric('JSHeapUsedSize')}
  }
  for(const mode of ['auto','fixed']){
    await page.evaluate(m=>(window as any).command('view',m),mode)
    await page.waitForTimeout(1500)
    const a=await sample()
    await page.waitForTimeout(5000)
    const b=await sample()
    console.log({mode,seconds:b.time-a.time,mainThreadMs:Math.round((b.cpu-a.cpu)*1000),callbacks:b.count-a.count,heapMB:Math.round(b.heap/1048576)})
  }
})
