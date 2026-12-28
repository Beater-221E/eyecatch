import {test,expect} from '@playwright/test'
import {existsSync} from 'node:fs'
import sharp from 'sharp'

test.use({serviceWorkers:'block'})
test('local V6 dance loads through the native bridge, seeks, loops and survives a reload',async({page},info)=>{
  const assets=['hbs-v6.glb','hbs-v6.zip','bibideba.vmd']
  test.skip(!assets.every(name=>existsSync('.local/'+name)))
  test.setTimeout(150000)
  let wasmRequests=0
  page.on('request',r=>{if(r.url().endsWith('/ammo-184.wasm')) wasmRequests++})
  for(const name of assets) await page.route('**/fixture/'+name,route=>route.fulfill({path:'.local/'+name}))
  await page.setViewportSize({width:1250,height:870})
  await page.addInitScript(()=>{
    const host={type:'host',studio:true,canWallpaper:true,displays:[
      {id:'main',x:0,y:0,w:1024,h:1024,primary:true}
    ],opened:true,active:false,blocked:false,paused:false,problem:'',startup:false,hbs:true,vrm:false,dance:true}
    const listeners=new Map<string,((ev:unknown)=>void)[]>()
    const emit=(kind:string,event:unknown)=>listeners.get(kind)?.forEach(fn=>fn(event))
    const browser=window as Window & {chrome?:{webview?:unknown}}
    browser.chrome??={}
    browser.chrome.webview={
      addEventListener(kind:string,fn:(e:unknown)=>void) {listeners.set(kind,[...listeners.get(kind)??[],fn])},
      releaseBuffer(){},
      async postMessage(e:{type:string,name:string,serial:string}) {
        if(e.type==='ready') queueMicrotask(()=>emit('message',{data:host}))
        if(e.type==='model') {
          const bytes=await (await fetch('/fixture/'+e.name)).arrayBuffer()
          emit('sharedbufferreceived',{getBuffer:()=>bytes,additionalData:{serial:e.serial}})
        }
        if(e.type==='output') sessionStorage.setItem('output',JSON.stringify(e))
      }
    }
  })
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(String(e)))
  const scene=page.locator('#scene'),seek=page.locator('#seek')
  const display=page.locator('#screens canvas')
  await page.goto('/desktop.html?studio')
  await expect(scene).toHaveValue('hbs',{timeout:25000})
  await expect(scene).toBeEnabled({timeout:25000})
  await page.locator('#view [data-value=fixed]').click()
  await scene.selectOption('dance')
  await expect(scene).toBeEnabled({timeout:60000})
  await expect(page.locator('#physics-note')).toContainText('Bullet')
  expect(wasmRequests).toBe(1)
  await expect(seek).toHaveAttribute('max','42100',{timeout:40000})
  await expect(scene).toHaveValue('dance')
  await expect(page.locator('#adjust-size')).toHaveValue('85')
  await page.getByRole('tab',{name:'解算',exact:true}).click()
  await expect(page.locator('#repeat')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('#rate')).toHaveValue('1')
  await expect(page.locator('#performance option:checked')).toHaveText('ビビデバ')
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAttribute('aria-label','播放动作')
  // Optional local visual check. Sample the real skinned WebGL output on a
  // fixed clock so a slow test GPU cannot change the timing of the dance.
  if(process.env.EYECATCH_DANCE_PREVIEW==='1') {
    test.setTimeout(180000)
    const samples:Buffer[]=[]
    const {width,height}=await display.evaluate((c:HTMLCanvasElement)=>({width:c.width,height:c.height}))
    for(let i=0;i<200;i++) {
      const frame=await display.evaluate(async(c:HTMLCanvasElement,ms)=>{
        const field=document.querySelector<HTMLInputElement>('#seek')!
        field.value=String(ms)
        field.dispatchEvent(new Event('input'))
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
        return c.toDataURL('image/png').split(',')[1]
      },18200+40*i)
      samples.push(await sharp(Buffer.from(frame,'base64')).removeAlpha().raw().toBuffer())
    }
    await sharp(Buffer.concat(samples),{raw:{width,height:height*samples.length,channels:3,pageHeight:height}})
      .webp({quality:91,effort:2,delay:samples.map(()=>40),loop:0}).toFile(info.outputPath('bibideba-preview.webp'))
  }
  const shots:Buffer[]=[]
  for(const t of [0,4000,8000,12000,16000,20000,26000,32000,36000,40000,42100]) {
    await seek.fill(String(t))
    await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
    shots.push(await display.screenshot({path:info.outputPath('dance-'+t+'.png')}))
  }
  expect(shots[0].equals(shots[3])).toBe(false)
  // Float rounding in GPU skinning can move the last colour bit.
  const raw=(image:Buffer)=>sharp(image).raw().toBuffer()
  const [start,end]=await Promise.all([raw(shots[0]),raw(shots.at(-1)!)])
  expect(start.filter((n,i)=>Math.abs(n-end[i])>3).length).toBeLessThan(50)
  await seek.fill('41999')
  await page.locator('#play').click()
  await expect.poll(async()=>Number(await seek.inputValue())).toBeLessThan(5000)
  await page.reload()
  await expect(seek).toHaveAttribute('max','42100',{timeout:35000})
  await expect(scene).toHaveValue('dance')
  await expect(page.locator('#physics-note')).toContainText('已读取本地缓存')
  await page.getByRole('tab',{name:'解算',exact:true}).click()
  const physics=page.locator('#physics')
  const stamp=()=>page.evaluate(async()=>new Promise<number>((resolve,reject)=>{
    const db=indexedDB.open('eyecatch-motion-physics')
    db.onsuccess=()=>{
      const get=db.result.transaction('poses').objectStore('poses').openCursor()
      get.onsuccess=()=>{resolve(get.result!.value.generated);db.result.close()}
      get.onerror=()=>reject(get.error)
    }
  }))
  const generated=await stamp()
  for(const mode of ['off','quality','eco','auto']) {
    await physics.selectOption(mode)
    await expect(scene).toBeEnabled()
    await expect(physics).toBeVisible()
    await expect(page.locator('#physics-advanced')).toBeVisible({visible:mode!=='off'})
    expect(await stamp()).toBe(generated)
  }
  await expect(page.locator('#physics-advanced')).toBeVisible()
  await expect(page.locator('#solver')).toHaveValue('bullet')
  await page.locator('#solver').selectOption('light')
  await page.locator('#adjust-swing').fill('48')
  expect(await stamp()).toBe(generated)
  await page.locator('#rebake').click()
  await expect(page.locator('#physics-note')).toContainText('已解算并保存',{timeout:20000})
  await expect(page.locator('#physics-note')).toContainText('轻量')
  expect(wasmRequests).toBe(1)
  expect(await stamp()).toBeGreaterThan(generated)
  await page.screenshot({path:info.outputPath('physics-controls.png')})
  await page.locator('#wallpaper').click()
  await expect.poll(()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('output')??'null'))).toMatchObject({playing:true,target:'wallpaper'})
  expect(errors).toEqual([])
})
