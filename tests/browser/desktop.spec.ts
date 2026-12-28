import {test,expect} from '@playwright/test'
import {existsSync,readFileSync} from 'node:fs'
import {zipSync} from 'fflate'
import type {Entry} from '../../src/desktop/bridge.ts'
import {headMotion} from './head-motion.ts'

test.use({serviceWorkers:'block'})

// Exercise the actual dashboard and renderer together without starting Explorer
// or requesting permissions on a CI machine. The native host is checked on Windows.
test('wallpaper and controls share screens, projection, transport and saved settings',async({context,page})=>{
  test.setTimeout(80000)
  test.skip(!existsSync('.local/hbs-v6.glb') || !existsSync('.local/performer.vrm'))
  const catalog:Entry[]=[]
  async function folder(kind:Entry['kind'],key:string,name:string,entry:string,path:string) {
    const id=kind+'-'+key
    catalog.push({id,kind,name,file:name+'.zip',entries:[entry],ext:entry.split('.').pop()!,revision:'1'})
    const body=Buffer.from(zipSync({[entry]:readFileSync(path)},{level:0}))
    await context.route('**/fixture/'+id,route=>route.fulfill({body}))
  }
  await folder('model','hbs','初音未来 V6 · 静态','hbs-v6.glb','.local/hbs-v6.glb')
  await folder('model','vrm','茶味式 · VRM','performer.vrm','.local/performer.vrm')
  await folder('motion','idle','放松待机','idle.vrma','public/motions/idle.vrma')
  await folder('scene','night','静夜','scene.json','docs/night-scene.json')
  await folder('preset','morning','晨光','preset.json','docs/morning-light.json')
  await context.addInitScript(catalog=>{
    const host={type:'host',canWallpaper:true,studio:false,displays:[
      {id:'main',x:0,y:0,w:1152,h:720,primary:true},
      {id:'side',x:1152,y:0,w:640,h:1024,primary:false}
    ],active:false,opened:true,paused:false,blocked:false,problem:'',hbs:false,vrm:false,dance:false,startup:false,catalog}
    const channel=new BroadcastChannel('desktop-integration-test')
    // Only the dashboard plays the role of the Windows host. A late frame
    // from the wallpaper cannot override a newer pause command.
    const listeners:((e:{data:unknown})=>void)[]=[]
    // Native WebView delivers a snapshot. Mutating the mock host in place
    // must not retroactively hide the previous opened -> closed transition.
    const emit=(data:unknown)=>listeners.forEach(listener=>listener({data:data===host?{...host}:data}))
    window.addEventListener('panel-open',event=>{
      host.opened=(event as CustomEvent<boolean>).detail
      emit(host)
      channel.postMessage(host)
    })
    channel.onmessage=e=>{
      if(e.data.type==='host') Object.assign(host,e.data)
      if(e.data.type==='ready') {channel.postMessage(host);return}
      if(e.data.type==='drawn') {
        host.active=true
        emit(host)
        channel.postMessage(host)
        return
      }
      emit(e.data)
    }
    let shared:(event:{getBuffer:()=>ArrayBuffer,additionalData:{serial:string}})=>void
    const webview={
      addEventListener(kind:string,fn:(event:unknown)=>void) {
        if(kind==='message') listeners.push(fn)
        if(kind==='sharedbufferreceived') shared=fn
      },
      releaseBuffer(){},
      async postMessage(event:{type:string,name:string,serial:string,value:string}) {
        if(event.type==='model') {
          const bytes=await (await fetch('/fixture/'+event.name)).arrayBuffer()
          shared({getBuffer:()=>bytes,additionalData:{serial:event.serial}})
          return
        }
        if(event.type==='savePreset') {sessionStorage.setItem('savedPreset',event.value);return}
        if(event.type==='output') sessionStorage.setItem('output',JSON.stringify(event))
        if(event.type==='ready') {emit(host);channel.postMessage(event);return}
        if(event.type==='pause') {
          host.paused=!host.paused
          emit(host)
          channel.postMessage(host)
        } else if(event.type!=='arrange') channel.postMessage(event)
      }
    }
    const browser=window as Window & {chrome?:{webview?:unknown}}
    browser.chrome??={}
    browser.chrome.webview=webview
  },catalog)
  const errors:string[]=[]
  const wall=await context.newPage()
  const pose=await headMotion(wall)
  for(const tab of [page,wall]) tab.on('pageerror',e=>errors.push(e.message))
  await page.setViewportSize({width:978,height:660})
  await page.goto('/desktop.html')
  await wall.goto('/wallpaper.html')
  const canvas=wall.locator('#paper'),panel=page.locator('#scene')
  await expect(page.locator('#running')).toContainText('运行中',{timeout:20000})
  await expect(panel).toHaveValue('model-hbs')
  await expect(page.locator('#screens img[src]')).toHaveCount(2)
  const panelOpen=(value:boolean)=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('panel-open',{detail})),value)
  await panelOpen(false)
  await expect(page.locator('#screens img[src]')).toHaveCount(0)
  await panelOpen(true)
  await expect(page.locator('#screens img[src]')).toHaveCount(2)
  await expect(canvas).toHaveAttribute('width','1792')
  await page.getByRole('button',{name:'单屏显示'}).click()
  await expect(canvas).toHaveAttribute('width','1152')
  await page.getByRole('button',{name:'选择显示器 2'}).click()
  await expect(canvas).toHaveAttribute('width','640')
  await expect(canvas).toHaveAttribute('height','1024')
  await page.getByRole('button',{name:'分屏取景'}).click()
  await expect(page.locator('#screens img[src]')).toHaveCount(2)
  await expect(canvas).toHaveAttribute('width','1792')
  // The editor and wallpaper are separate WebViews. Drafts should reach
  // the actual renderer without overwriting the last committed settings.
  const stored=()=>wall.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.2')!))
  await page.locator('#open-rig').click()
  await page.locator('#rig-yaw').fill('29')
  await page.locator('#rig-seat-distanceMm').fill('720')
  await page.locator('#rig-grid').click()
  await expect(page.locator('#rig-live img[src]')).toHaveCount(2)
  expect((await stored()).tuning).toEqual({})
  await page.locator('#rig-save').click()
  await expect.poll(stored).toMatchObject({layout:'span',tuning:{side:{yaw:29}},viewer:{distanceMm:720}})
  // The control window needs the physical eye for each decoded pair. A
  // moving viewer changes the wall's warp, without changing the preview scale.
  const side=page.locator('#screens .monitor').last()
  const warp=()=>side.evaluate(element=>element.style.transform)
  await expect(side).toHaveCSS('transform',/matrix3d/)
  const base=await warp(),bounds=await page.locator('#screens').boundingBox()
  await page.locator('#view [data-value=camera]').click()
  await pose(0)
  await pose(1)
  await expect.poll(warp).not.toBe(base)
  expect(await page.locator('#screens').boundingBox()).toEqual(bounds)
  await page.locator('#view [data-value=fixed]').click()
  await expect.poll(warp).toBe(base)
  await page.getByRole('button',{name:'分屏取景'}).click()
  await expect.poll(async()=>(await stored()).layout).toBe('each')
  await page.locator('#pause').click()
  await expect(page.locator('#running')).toContainText('已暂停')
  await page.locator('#pause').click()
  await page.locator('#environment').selectOption('plain')
  await expect.poll(stored).toMatchObject({background:'plain'})
  await page.getByRole('tab',{name:'渲染',exact:true}).click()
  await page.locator('#preset').selectOption('preset-morning')
  await expect.poll(stored).toMatchObject({presetId:'preset-morning'})
  await expect(page.locator('#adjust-hair')).toHaveValue('54')
  await page.locator('#save').click()
  const preset=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('savedPreset')!))
  expect(preset).toMatchObject({version:2,hair:54})
  expect(preset).not.toHaveProperty('background')
  await expect(page.locator('#background')).toHaveCount(0)
  await page.locator('#style').selectOption('pbr')
  await expect.poll(stored).toMatchObject({background:'plain',profile:{style:'pbr'}})
  await page.locator('#preset').selectOption('default')
  await expect.poll(stored).toMatchObject({background:'plain',profile:{style:'cel',hair:62}})
  await expect(page.locator('#environment')).toHaveValue('plain')
  await page.getByRole('tab',{name:'场景',exact:true}).click()
  await panel.selectOption('model-vrm')
  const performance=page.locator('#performance')
  await expect(performance).toHaveValue('3',{timeout:20000})
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAttribute('aria-label','播放动作')
  await performance.selectOption('motion-idle')
  await expect.poll(stored,{timeout:12000}).toMatchObject({motion:4,performanceId:'motion-idle'})
  await expect(performance).toHaveValue('motion-idle')
  await page.locator('#rate').selectOption('1.5')
  await expect(page.locator('#rate')).toHaveValue('1.5')
  await page.getByRole('tab',{name:'设置',exact:true}).click()
  await page.locator('#fps').selectOption('15')
  await expect.poll(async()=>wall.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.2')??'{}').fps)).toBe(15)
  await Promise.all([wall.waitForResponse('**/fixture/motion-idle'),wall.reload()])
  await expect(performance).toHaveValue('motion-idle',{timeout:20000})
  await expect(performance).toBeEnabled({timeout:20000})
  await expect(page.locator('#rate')).toHaveValue('1.5')
  await expect(page.locator('#fps')).toHaveValue('15')
  await expect(page.locator('[data-value=each]')).toHaveAttribute('aria-pressed','true')
  await page.getByRole('tab',{name:'场景',exact:true}).click()
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAttribute('aria-label','播放动作')
  await page.locator('#seek').fill('1200')
  await expect(page.locator('#seek')).toHaveValue('1200')
  await page.getByRole('button',{name:'恢复桌面'}).click()
  await expect.poll(async()=>wall.evaluate(()=>JSON.parse(sessionStorage.getItem('output')!)))
    .toMatchObject({target:'studio',time:1200,playing:false,paused:false})
  expect(errors).toEqual([])
})
