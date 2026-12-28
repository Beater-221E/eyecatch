import {test,expect,type Locator} from '@playwright/test'
import {existsSync} from 'node:fs'

async function center(node:Locator) {
  const r=(await node.boundingBox())!
  return {x:r.x+r.width/2,y:r.y+r.height/2}
}

test('three-view editor previews the physical screens, cancels, saves and maps drags back to tilted panels',async({page},testInfo)=>{
  test.setTimeout(70000)
  test.skip(!existsSync('.local/hbs-v6.glb'))
  await page.setViewportSize({width:1150,height:706})
  await page.addInitScript(()=>{
    const host={type:'host',studio:true,canWallpaper:true,displays:[
      {id:'main',x:0,y:0,w:1440,h:900,diagonalMm:356.265,primary:true},
      {id:'side',x:1440,y:0,w:800,h:1280,diagonalMm:405.66,primary:false}
    ],opened:true,active:false,blocked:false,paused:false,problem:'',startup:false,hbs:true,vrm:false}
    const browser=window as Window & {chrome?:{webview?:unknown}}
    browser.chrome??={}
    const messages:((e:{data:unknown})=>void)[]=[]
    browser.chrome.webview={
      addEventListener:(kind:string,fn:(e:{data:unknown})=>void)=>{if(kind==='message') messages.push(fn)},
      postMessage:(ev:{type:string})=>{if(ev.type==='ready') queueMicrotask(()=>messages.forEach(f=>f({data:host})))}
    }
  })
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.2')!))
  const open=page.locator('#open-rig'),dialog=page.locator('#rig'),side=page.locator('.monitor').last()
  await page.goto('/desktop.html?studio')
  await expect(open).toBeEnabled({timeout:20000})
  await page.locator('#view [data-value=fixed]').click()
  const before=await prefs()
  await open.click()
  await expect(dialog).toBeVisible()
  const help=dialog.getByRole('button',{name:'三视图操作说明'})
  await expect(dialog.locator('#rig-help')).toBeHidden()
  await help.click()
  await expect(dialog.locator('#rig-help')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog.locator('#rig-help')).toBeHidden()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('#rig-origin')).toBeHidden()
  await expect(dialog.locator('svg [data-screen]')).toHaveCount(6)
  await expect(dialog.locator('#screens canvas:visible')).toHaveCount(2)
  await expect(page.locator('#rig-screen')).toHaveValue('side')
  const pixels=()=>side.locator('canvas').evaluate(c=>(c as HTMLCanvasElement).toDataURL())
  await page.waitForTimeout(200)
  const flat=await pixels()
  await page.screenshot({path:testInfo.outputPath('rig-flat.png')})
  await page.locator('#rig-grid').click()
  await expect.poll(async()=>await pixels()!==flat).toBe(true)
  await page.locator('#rig-grid').click()
  await expect.poll(async()=>await pixels()===flat).toBe(true)
  async function drag(a:{x:number,y:number},x:number,y:number) {
    await page.mouse.move(a.x,a.y)
    await page.mouse.down()
    await page.mouse.move(x,y,{steps:7})
    await page.mouse.up()
  }
  for(const [kind,key] of [['front','roll'],['side','pitch'],['top','yaw']]) {
    const knob=await center(dialog.locator('#rig-'+kind+' [data-rotate]'))
    const pivot=await center(dialog.locator('#rig-'+kind+' [data-pivot]'))
    const x=knob.x-pivot.x,y=knob.y-pivot.y,a=kind==='side'?-.18:.18
    await drag(knob,pivot.x+x*Math.cos(a)-y*Math.sin(a),pivot.y+x*Math.sin(a)+y*Math.cos(a))
    expect(Number(await page.locator('#rig-'+key).inputValue())).toBeGreaterThan(6)
  }
  const target=await center(page.locator('#rig-top [data-screen=side]'))
  await drag(target,target.x+10,target.y+10)
  expect(Number(await page.locator('#rig-zMm').inputValue())).toBeGreaterThan(5)
  await expect.poll(async()=>await pixels()!==flat).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(await prefs()).toEqual(before)
  await expect(page.locator('#backdrop canvas:visible')).toHaveCount(2)
  await open.click()
  await page.locator('#rig-screen').selectOption('main')
  await expect(page.locator('#rig-yaw')).toBeDisabled()
  await expect(dialog.locator('#rig-origin')).toBeVisible()
  await page.locator('#rig-screen').selectOption('side')
  await page.locator('#rig-zMm').fill('700')
  await expect(page.locator('#rig-save')).toBeDisabled()
  await expect(page.locator('#rig-warning')).toContainText('屏幕 2')
  await page.locator('#rig-reset').click()
  for(const [key,v] of Object.entries({yaw:34,pitch:5,offsetMm:14,zMm:8,'seat-distanceMm':670,'seat-xMm':45}))
    await page.locator('#rig-'+key).fill(String(v))
  await page.locator('#rig-natural').click()
  await expect(page.locator('#rig-save')).toBeEnabled()
  await expect.poll(async()=>await pixels()!==flat).toBe(true)
  await page.screenshot({path:testInfo.outputPath('rig-fold.png')})
  await page.locator('#rig-save').click()
  await expect(dialog).toBeHidden()
  expect(await prefs()).toMatchObject({layout:'span',gain:1,tuning:{side:{yaw:34,pitch:5,offsetMm:14,zMm:8}},viewer:{distanceMm:670,xMm:45}})
  await page.reload()
  await expect(open).toBeEnabled({timeout:20000})
  await expect(side).toHaveCSS('transform',/matrix3d/)
  await page.screenshot({path:testInfo.outputPath('rig-result.png')})
  const point=await center(side),left=await center(page.locator('.monitor').first())
  await drag(left,point.x,point.y)
  await expect.poll(async()=>(await prefs()).target).toBe('side')
  const p=(await prefs()).positions['span:side']
  expect(Math.abs(p.x)).toBeLessThan(10)
  expect(Math.abs(p.y)).toBeLessThan(10)
  await page.screenshot({path:testInfo.outputPath('rig-portrait.png')})
  await open.click()
  await expect(page.locator('#rig-yaw')).toHaveValue('34')
  await expect(page.locator('#rig-seat-distanceMm')).toHaveValue('670')
  await page.locator('#rig-grid').click()
  await expect(page.locator('#rig-grid')).toHaveAttribute('aria-pressed','true')
  await page.waitForTimeout(160)
  await page.screenshot({path:testInfo.outputPath('rig-grid.png')})
  await page.setViewportSize({width:490,height:530})
  await expect.poll(()=>dialog.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true)
  await page.locator('#rig-cancel').click()
  expect(errors).toEqual([])
})
