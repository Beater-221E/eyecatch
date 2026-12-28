import {expect,test} from '@playwright/test'
import {existsSync} from 'node:fs'
import sharp from 'sharp'
import {headMotion} from './head-motion.ts'

// Equal weight per iris even when hair hides part of one eye at an angle.
async function eyeMidpoint(png:Buffer,seam:number,eyeLine:number) {
  const {data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true})
  const eyes=[{x:0,y:0,n:0},{x:0,y:0,n:0}]
  for(let y=Math.round(eyeLine)-16;y<=eyeLine+16;y++) for(let x=Math.round(seam)-19;x<=seam+19;x++) {
    const i=(y*info.width+x)*3,r=data[i],g=data[i+1],b=data[i+2]
    if(b>165 && b-r>100 && b-g>26 && g>90) {
      const eye=eyes[Number(x>=seam)]
      eye.x+=x;eye.y+=y;eye.n++
    }
  }
  for(const eye of eyes) expect(eye.n).toBeGreaterThan(1)
  return {x:eyes.reduce((v,p)=>v+p.x/p.n/2,0),y:eyes.reduce((v,p)=>v+p.y/p.n/2,0)}
}

test.use({serviceWorkers:'block'})
test('a portrait stays on a tilted hinge during camera motion and zooming never moves it',async({page},testInfo)=>{
  test.skip(!existsSync('.local/hbs-v6.glb'))
  test.setTimeout(80000)
  const pose=await headMotion(page)
  await page.setViewportSize({width:1200,height:820})
  await page.addInitScript(()=>{
    const state={type:'host',studio:true,canWallpaper:true,displays:[
      {id:'main',x:0,y:0,w:2880,h:1800,diagonalMm:356.265,primary:true},
      {id:'side',x:2880,y:0,w:1600,h:2560,diagonalMm:405.66,primary:false}
    ],opened:true,active:false,blocked:false,paused:false,problem:'',startup:false,hbs:true,vrm:false}
    const events:((ev:{data:unknown})=>void)[]=[]
    const browser=window as Window & {chrome?:{webview?:unknown}}
    browser.chrome??={}
    browser.chrome.webview={
      addEventListener:(kind:string,fn:(ev:{data:unknown})=>void)=>{if(kind==='message') events.push(fn)},
      postMessage:(ev:{type:string})=>{if(ev.type==='ready') queueMicrotask(()=>events.forEach(f=>f({data:state})))}
    }
  })
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('/desktop.html?studio')
  const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.2')!))
  const left=page.locator('.monitor').first(),right=page.locator('.monitor').last()
  await expect(page.locator('#open-rig')).toBeEnabled({timeout:20000})
  await page.locator('#open-rig').click()
  await page.locator('#rig-yaw').fill('42')
  await page.locator('#rig-save').click()
  await page.locator('#view [data-value=camera]').click()
  await page.locator('#shots [data-value="3.4"]').click()
  await page.locator('#position-tools summary').click()
  await page.locator('#adjust-x').fill('50')
  await pose(0)
  const screen=page.locator('#screens')
  const screenshot=(name:string)=>screen.screenshot({path:testInfo.outputPath(name+'.png')})
  const front=await screenshot('orbit-neutral')
  const saved=await prefs()
  await right.click()
  expect(await prefs()).toEqual(saved)
  await pose(1)
  const east=await screenshot('orbit-right')
  await pose(-1)
  const west=await screenshot('orbit-left')
  expect(east.equals(west)).toBe(false)
  expect(east.equals(front)).toBe(false)
  const main=(await left.boundingBox())!,area=(await screen.boundingBox())!
  // At close range the projected eyes must land on the configured anchor itself.
  const seam=main.x+main.width-area.x,eyeLine=main.y-area.y+main.height*.5
  const neutral=await eyeMidpoint(front,seam,eyeLine)
  expect(Math.abs(neutral.x-seam)).toBeLessThan(3)
  expect(Math.abs(neutral.y-eyeLine)).toBeLessThan(3)
  for(const image of [east,west]) {
    const eye=await eyeMidpoint(image,seam,eyeLine)
    expect(Math.hypot(eye.x-neutral.x,eye.y-neutral.y)).toBeLessThan(3)
  }
  await pose(0)
  await page.locator('#focus-preview').click()
  await page.locator('#devices button').last().click()
  await expect(left).toBeHidden()
  await expect(right).toHaveCSS('transform',/matrix3d/)
  await page.keyboard.press('Escape')
  expect(await prefs()).toEqual(saved)
  // Move the anchor to the opposite half and ensure a click at the seam
  // cannot revive a previously saved per-monitor position.
  const box=(await left.boundingBox())!
  await page.mouse.move(box.x+box.width-9,box.y+box.height*.4)
  await page.mouse.down()
  await page.mouse.move(box.x+box.width+5,box.y+box.height*.4,{steps:5})
  await page.mouse.up()
  const moved=await prefs()
  expect(moved.spanPoint.id).toBe('side')
  await left.click()
  expect((await prefs()).spanPoint).toEqual(moved.spanPoint)
  await page.locator('#layout [data-value=each]').click()
  await left.click()
  await page.locator('#open-rig').click()
  await page.locator('#rig-save').click()
  expect((await prefs()).target).toBe('side')
  expect((await prefs()).spanPoint).toEqual(moved.spanPoint)
  await page.getByRole('tab',{name:'设置',exact:true}).click()
  await page.locator('#lens-calibration summary').click()
  const lens=page.locator('#hfov')
  await expect(lens).toHaveValue('65')
  await lens.fill('72.5')
  await lens.blur()
  expect((await prefs()).hfov).toBe(72.5)
  await page.reload()
  await expect(page.locator('#open-rig')).toBeEnabled({timeout:20000})
  expect((await prefs()).spanPoint).toEqual(moved.spanPoint)
  await expect(lens).toHaveValue('72.5')
  expect(errors).toEqual([])
})
