// Windows, private fixtures and a fresh, isolated browser profile. No server required.
import { chromium } from '@playwright/test'
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'

const root=resolve(process.argv[2]??'dist')
const folder=process.env.PHYSICS_FOLDER??'release/EyeCatch/Physics'
const seeds=process.env.EXPECT_PHYSICS==='seed'?readdirSync(folder).filter(x=>/^pose-[0-9a-f]{64}\.bin$/.test(x)).map(x=>x.slice(0,-4)):[]
const browser=await chromium.launch({channel:existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')?'chrome':undefined,
  args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling']})
try {
  const page=await browser.newPage({serviceWorkers:'block'})
  const errors=[]
  let wasm=0
  page.on('request',r=>{if(r.url().endsWith('/ammo-184.wasm')) wasm++})
  page.on('pageerror',e=>errors.push(e.message))
  const origin='http://127.0.0.1:4199'
  const fixtures=new Set(['hbs-v6.glb','hbs-v6.zip','bibideba.vmd'])
  await page.route('**/*',async r=>{
    const {origin:host,pathname:path}=new URL(r.request().url())
    if(host!==origin) return r.abort()
    if(path.startsWith('/fixture/') && seeds.includes(path.slice(9))) return r.fulfill({path:resolve(folder,path.slice(9)+'.bin')})
    if(path.startsWith('/fixture/') && fixtures.has(path.slice(9))) return r.fulfill({path:resolve('.local',path.slice(9))})
    if(path==='/wallpaper.html' || /^\/assets\/[\w.-]+$/.test(path)) return r.fulfill({path:root+path})
    return r.abort()
  })
  await page.addInitScript(baked=>{
    const events=new Map()
    const send=data=>events.get('message')?.({data})
    const cmd=(key,value)=>send({type:'change',key,value})
    const b=window.chrome??={}
    const state=window.stats={drawn:false,busy:true,time:0,frames:0,bake:'',ready:0}
    const clear=WebGL2RenderingContext.prototype.clear
    let newFrame=true
    const raf=window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame=fn=>raf(t=>{newFrame=true;fn(t)})
    WebGL2RenderingContext.prototype.clear=function(mask){
      if(newFrame) {state.frames++;newFrame=false}
      return clear.call(this,mask)
    }
    b.webview={addEventListener:(k,f)=>events.set(k,f),releaseBuffer(){},async postMessage(e){
      if(e.type==='ready') queueMicrotask(()=>send({type:'host',baked,displays:[
        {id:'a',x:0,y:0,w:960,h:600,hz:120,primary:true},{id:'b',x:-600,y:0,w:600,h:960,hz:120,primary:false}
      ],opened:false,active:true,blocked:false,paused:false,problem:'',startup:false,hbs:false,vrm:false,dance:true}))
      if(e.type==='model') {
        const data=await (await fetch('/fixture/'+e.name)).arrayBuffer()
        events.get('sharedbufferreceived')({getBuffer:()=>data,additionalData:{serial:e.serial}})
      }
      if(e.type==='status') {
        state.busy=e.busy;state.bake=e.physics?.state;state.duration=e.duration
        state.solver=e.physics?.parameters?.solver
        if(state.bake==='baking') state.began??=performance.now()
        if(state.bake==='baked' && state.began) state.bakeMs??=Math.round(performance.now()-state.began)
      }
      if(e.type==='failure' || e.type==='notice') state.problem=e.message
      if(e.type==='drawn') {state.drawn=true;state.ready=performance.now()}
    }}
    window.command=cmd
  },seeds)
  const cdp=await browser.newBrowserCDPSession()
  const session=await page.context().newCDPSession(page)
  await session.send('Performance.enable')
  async function sample() {
    const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
    const cpu=processInfo.reduce((n,p)=>n+p.cpuTime,0)
    const {metrics}=await session.send('Performance.getMetrics')
    const metric=name=>metrics.find(m=>m.name===name).value
    const info=await page.evaluate(()=>window.stats)
    return {time:metric('Timestamp'),thread:metric('TaskDuration'),cpu,frames:info?.frames??0}
  }
  const summary=(a,b)=>{
    const s=b.time-a.time
    return {seconds:+s.toFixed(2),cpuSeconds:+(b.cpu-a.cpu).toFixed(3),corePercent:+(100*(b.cpu-a.cpu)/s).toFixed(2),
      mainThreadMs:Math.round(1000*(b.thread-a.thread)),fps:+((b.frames-a.frames)/s).toFixed(1)}
  }
  const start=await sample()
  for(const pass of [1,2]) {
    await page.goto(origin+'/wallpaper.html')
    await page.waitForFunction(()=>window.stats.drawn && !window.stats.busy,null,{timeout:90000})
    const info=await page.evaluate(()=>window.stats)
    console.log('open',pass,JSON.stringify(info))
    assert.equal(info.duration,42100)
    assert.equal(info.problem,undefined)
    if(process.env.EXPECT_SOLVER) assert.equal(info.solver,process.env.EXPECT_SOLVER)
    if(process.env.EXPECT_SOLVER==='bullet') assert.equal(wasm,seeds.length?0:1)
    if(pass===1) console.log('startup',summary(start,await sample()))
    if(process.env.EXPECT_PHYSICS) assert.equal(info.bake,pass===1 && !seeds.length?'baked':'cached')
  }
  await page.evaluate(()=>window.command('view','fixed'))
  await page.waitForTimeout(2000)
  for(const time of [0,14000,28000]){
    await page.evaluate(ms=>window.command('seek',ms),time)
    const a=await sample()
    await page.waitForTimeout(6500)
    console.log(JSON.stringify(summary(a,await sample())))
  }
  console.log('logical CPUs',await page.evaluate(()=>navigator.hardwareConcurrency))
  assert.deepEqual(errors,[])
} finally {await browser.close()}
