import {test,expect} from '@playwright/test'
import {existsSync,readFileSync} from 'node:fs'
import {zipSync} from 'fflate'
import type {Entry,Host} from '../../src/desktop/bridge.ts'

test.use({serviceWorkers:'block'})
test('Windows catalogue restores 1.6, pairs performances, updates live and recovers after removal',async({page},info)=>{
  test.setTimeout(110000)
  const item=(kind:Entry['kind'],key:string,name:string,entry:string):Entry=>
    ({id:kind+'-'+key,kind,name,file:name+'.zip',ext:entry.split('.').pop()!,entries:[entry],revision:'1'})
  const catalog=[
    item('model','hbs','初音未来 V6 · 静态','hbs-v6.glb'),
    item('model','pmx','初音未来 V6 · PMX','HBS Hatsune Miku V6.pmx'),
    item('model','vrm','茶味式 · VRM','performer.vrm'),
    item('motion','dance','ビビデバ','bibideba.vmd'),
    item('motion','idle','放松待机','idle.vrma'),
    item('scene','night','静夜','scene.json'),
    item('preset','morning','晨光','preset.json')
  ]
  const files:Record<string,string>={
    'model-hbs':'.local/hbs-v6.glb','model-pmx':'.local/hbs-v6.zip','model-vrm':'.local/performer.vrm',
    'motion-dance':'.local/bibideba.vmd','motion-idle':'public/motions/idle.vrma',
    'scene-night':'docs/night-scene.json','preset-morning':'docs/morning-light.json'
  }
  test.skip(Object.values(files).some(path=>path.startsWith('.local/') && !existsSync(path)))
  // The native host sends a ZIP for each folder. The PMX palette is the
  // only additional request for raw GLB bytes, separate from the model ZIP.
  for(const {id,entries} of catalog) {
    const path=files[id]
    if(id==='model-pmx') await page.route('**/fixture/'+id,r=>r.fulfill({path}))
    else {
      const raw=readFileSync(path)
      const data=id==='preset-morning'?Buffer.from(JSON.stringify({...JSON.parse(raw.toString()),version:1,background:'stage'})):raw
      const body=Buffer.from(zipSync({[entries[0]]:data},{level:0}))
      await page.route('**/fixture/'+id,r=>r.fulfill({body}))
    }
  }
  await page.route('**/fixture/hbs-v6.glb',r=>r.fulfill({path:files['model-hbs']}))
  const bad=Buffer.from(zipSync({'scene.json':Buffer.from('{')}))
  await page.route('**/fixture/scene-bad',r=>r.fulfill({body:bad}))
  const host:Host={type:'host',studio:true,canWallpaper:true,displays:[
    {id:'main',x:0,y:0,w:1152,h:720,hz:120,primary:true,diagonalMm:356.265},
    {id:'side',x:-640,y:0,w:640,h:1024,hz:120,primary:false,diagonalMm:405.661}
  ],opened:true,active:false,blocked:false,paused:false,problem:'',startup:false,hbs:false,vrm:false,dance:false,catalog}
  await page.addInitScript(initial=>{
    const browser=window as Window & {chrome?:{webview?:unknown}}
    browser.chrome??={}
    const events=new Map<string,(e:unknown)=>void>()
    const emit=(data:unknown)=>events.get('message')?.({data})
    Object.assign(window,{rescan:emit})
    browser.chrome.webview={
      addEventListener(k:string,f:(e:unknown)=>void){events.set(k,f)},releaseBuffer(){},
      async postMessage(e:{type:string,name:string,kind:string,serial:string}){
        if(e.type==='ready') queueMicrotask(()=>emit(initial))
        if(e.type==='model') {
          const bytes=await (await fetch('/fixture/'+e.name)).arrayBuffer()
          events.get('sharedbufferreceived')?.({getBuffer:()=>bytes,additionalData:{serial:e.serial}})
        }
        if(e.type==='openFolder') sessionStorage.folder=e.kind
        if(e.type==='importFolder') sessionStorage.importFolder=e.kind
      }
    }
  },host)
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.2')??'{}'))
  const ready=async()=>{await expect(page.locator('#scene')).toBeEnabled({timeout:60000})}
  const rescan=async()=>page.evaluate(data=>(window as any).rescan(data),host)
  await page.goto('/desktop.html?studio')
  await expect(page.locator('#scene')).toHaveValue('model-hbs',{timeout:25000})
  await ready()
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  const sceneTab=page.getByRole('tab',{name:'场景'}),renderTab=page.getByRole('tab',{name:'渲染'})
  const physicsTab=page.getByRole('tab',{name:'解算'})
  await expect(page.locator('#panel-scene .asset-row label')).toHaveText(['模型','动作','背景'])
  await expect(page.locator('#panel-render .asset-row label')).toHaveText(['方案'])
  await expect(page.locator('#motion,#advanced-rig,#offset,#reset')).toHaveCount(0)
  await physicsTab.click()
  await expect(page.locator('#physics-empty')).toContainText('不支持物理解算')
  await sceneTab.click()
  for(const kind of ['model','motion','scene','preset']) {
    if(kind==='preset') await renderTab.click()
    await page.locator('[data-folder='+kind+']').click()
    expect(await page.evaluate(()=>sessionStorage.folder)).toBe(kind)
    await page.locator('[data-import='+kind+']').click()
    expect(await page.evaluate(()=>sessionStorage.importFolder)).toBe(kind)
  }
  await sceneTab.click()
  await page.locator('#view [data-value=fixed]').click()
  await page.locator('#layout [data-value=span]').click()
  await page.locator('#devices button').last().click()
  await page.locator('#focus-preview').click()
  await page.locator('#center-actor').click()
  expect((await prefs()).target).toBe('main')
  expect((await prefs()).spanPoint.x).toBeCloseTo(0)
  await page.locator('#environment').selectOption('scene-night')
  await ready()
  expect((await prefs()).environmentId).toBe('scene-night')
  await renderTab.click()
  await page.locator('#preset').selectOption('preset-morning')
  await ready()
  expect(await prefs()).toMatchObject({profile:{hair:54,version:2},background:'gallery',environmentId:'scene-night'})
  expect((await prefs()).profile).not.toHaveProperty('background')
  await page.locator('#preset').selectOption('default')
  await ready()
  await expect(page.locator('#environment')).toHaveValue('scene-night')
  await page.locator('#preset').selectOption('preset-morning')
  await ready()
  await page.getByRole('tab',{name:'设置',exact:true}).click()
  const fps=page.locator('#fps'),tip=page.locator('#refresh-info')
  const help=page.getByRole('button',{name:'帧率上限说明'})
  await expect(fps).toHaveValue('30')
  await expect(tip).toBeHidden()
  await expect(fps.locator('option[value="system"]')).toContainText('120 Hz')
  await fps.hover()
  await expect(tip).toBeVisible()
  await expect(tip).toContainText('120 Hz')
  await expect(tip).toContainText('30 FPS')
  await page.mouse.move(2,3)
  await expect(tip).toBeHidden()
  await help.click()
  await page.mouse.move(2,3)
  await expect(tip).toBeVisible()
  await page.screenshot({path:info.outputPath('fps-help.png')})
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await expect(fps).toHaveValue('30')
  await fps.selectOption('120')
  host.displays[1].hz=60
  await rescan()
  await expect(fps).toHaveValue('120')
  await expect(fps.locator('option:checked')).toContainText('生效 60')
  await expect(tip).toContainText('最低刷新率 60 Hz')
  await page.locator('#layout [data-value=single]').click()
  await expect(fps.locator('option:checked')).toHaveText('120 FPS')
  await page.locator('#layout [data-value=span]').click()
  await fps.selectOption('system')
  expect((await prefs()).fps).toBe('system')
  await expect(page.locator('#refresh-info')).toContainText('60 FPS')
  await expect(page.locator('#fps option[value="120"]')).toHaveCount(0)
  await page.evaluate(()=>{
    const key='desktop.preferences.2'
    const p=JSON.parse(localStorage.getItem(key)!)
    p.profile={...p.profile,version:1,background:'plain'}
    delete p.background
    localStorage.removeItem(key)
    localStorage.setItem('desktop.preferences.1',JSON.stringify({...p,model:'dance',size:.85,motion:0,layout:'each'}))
  })
  await Promise.all([page.waitForResponse('**/fixture/hbs-v6.glb'),page.reload()])
  await expect(page.locator('#scene')).toHaveValue('model-pmx',{timeout:30000})
  await ready()
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.1')!).profile.version)).toBe(1)
  expect((await prefs()).profile.version).toBe(2)
  await expect(page.locator('#performance')).toHaveValue('motion-dance')
  await expect(page.locator('#performance option:checked')).toHaveText('ビビデバ')
  expect(await prefs()).toMatchObject({model:'model-pmx',motion:0,performanceId:'motion-dance'})
  await expect(page.locator('#seek')).toHaveAttribute('max','42100')
  await expect(page.locator('#performance option[value=motion-idle]')).toHaveCount(0)
  await expect(page.locator('#environment')).toHaveValue('scene-night')
  await expect(page.locator('#physics-note')).toContainText('已解算并保存')
  await expect(page.locator('#physics-note')).toContainText('Bullet')
  await page.locator('#play').click()
  await page.locator('#seek').fill('14000')
  await page.getByRole('button',{name:'动作与表情说明'}).click()
  await expect(page.locator('#action-tip')).toContainText('VMD')
  await expect(page.locator('#action-tip')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#action-tip')).toBeHidden()
  await page.screenshot({path:info.outputPath('library.png')})
  await physicsTab.click()
  await expect(page.locator('#physics-tools')).toBeVisible()
  await expect(page.locator('#performance')).toBeHidden()
  await expect(page.locator('#seek')).toHaveValue('14000')
  await sceneTab.click()
  await page.locator('#performance').selectOption('still')
  await expect(page.locator('#clips')).toBeHidden()
  await physicsTab.click()
  await expect(page.locator('#physics-empty')).toContainText('选择动作')
  await expect(page.locator('#physics-tools')).toBeHidden()
  await sceneTab.click()
  await page.locator('#performance').selectOption('motion-dance')
  await ready()
  await expect(page.locator('#clips')).toBeVisible()
  await expect(page.locator('#physics-note')).toContainText('已读取本地缓存')
  host.catalog=[...catalog,item('scene','bad','损坏场景','scene.json')]
  await rescan()
  await expect(page.locator('#environment option[value=scene-bad]')).toHaveText('损坏场景')
  await page.locator('#environment').selectOption('scene-bad')
  await ready()
  await expect(page.locator('#environment')).toHaveValue('scene-night')
  // A rescan while displaying a non-actor scene should apply on return.
  await page.locator('#scene').selectOption('0')
  await physicsTab.click()
  await expect(page.locator('#physics-empty')).toContainText('选择角色模型')
  await sceneTab.click()
  host.catalog=catalog.filter(e=>e.kind!=='scene' && e.id!=='motion-dance')
  await rescan()
  await page.locator('#scene').selectOption('model-pmx')
  await ready()
  await expect(page.locator('#environment')).toHaveValue('plain')
  await expect(page.locator('#performance')).toHaveValue('still')
  await page.locator('#scene').selectOption('model-vrm')
  await ready()
  await page.locator('#performance').selectOption('motion-idle')
  await ready()
  await expect(page.locator('#clips')).toBeVisible()
  await expect(page.locator('#preset')).toHaveValue('preset-morning')
  await expect(page.locator('#physics-note')).toContainText('已解算并保存')
  await page.locator('#performance').selectOption('1')
  await ready()
  await expect(page.locator('#physics-note')).toContainText('已解算并保存')
  await page.locator('#performance').selectOption('motion-idle')
  await ready()
  await expect(page.locator('#physics-note')).toContainText('已读取本地缓存')
  await page.locator('#performance').selectOption('1')
  await ready()
  await expect(page.locator('#physics-note')).toContainText('已读取本地缓存')
  host.catalog=host.catalog.filter(e=>e.id!=='motion-idle')
  await rescan()
  await ready()
  await expect(page.locator('#performance')).toHaveValue('1')
  await expect(page.locator('#performance option[value="4"]')).toHaveCount(0)
  await expect(page.locator('#performance option[value=motion-idle]')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#scene')).toHaveValue('model-vrm',{timeout:30000})
  await ready()
  await expect(page.locator('#physics-note')).toContainText('已读取本地缓存')
  expect(errors).toEqual([])
})
