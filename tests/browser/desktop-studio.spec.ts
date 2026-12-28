import {test,expect,type Locator} from '@playwright/test'
import {existsSync} from 'node:fs'

// The EXE's studio hosts both the controls and live views in one WebView.
test('studio keeps framing and scale across the seam, calibrates monitors and sends the wallpaper state',async({page,context},testInfo)=>{
  test.skip(!existsSync('.local/hbs-v6.glb') || !existsSync('.local/performer.vrm'))
  test.setTimeout(60000)
  await page.clock.install()
  await context.grantPermissions(['camera'])
  await page.addInitScript(()=>{
    const host={type:'host',studio:true,canWallpaper:true,displays:[
      {id:'main',x:0,y:0,w:1152,h:720,primary:true,diagonalMm:356.265},
      {id:'side',x:1152,y:0,w:640,h:1024,primary:false,diagonalMm:405.661}
    ],opened:true,active:false,blocked:false,paused:false,problem:'',startup:false,hbs:true,vrm:true}
    const listeners:((e:{data:unknown})=>void)[]=[]
    window.addEventListener('studio-open',event=>{
      const opened=(event as CustomEvent<boolean>).detail
      listeners.forEach(fn=>fn({data:{...host,opened}}))
    })
    const browser=window as Window & {chrome?:{webview?:unknown}}
    browser.chrome??={}
    browser.chrome.webview={
      addEventListener(kind:string,fn:(e:{data:unknown})=>void) {
        if(kind==='message') listeners.push(fn)
      },
      postMessage(event:{type:string}) {
        if(event.type==='ready') queueMicrotask(()=>listeners.forEach(fn=>fn({data:host})))
        if(event.type==='output') sessionStorage.setItem('output',JSON.stringify(event))
      }
    }
    // Count requests across reloads. Playwright supplies a synthetic video device.
    const capture=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=constraints=>{
      sessionStorage.setItem('cameraRequests',String(Number(sessionStorage.getItem('cameraRequests'))+1))
      return capture(constraints)
    }
  })
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const calls=()=>page.evaluate(()=>Number(sessionStorage.getItem('cameraRequests')))
  const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.2')??'{}'))
  const monitors=page.locator('#screens .monitor'),gain=page.locator('#adjust-gain')
  const ready=async()=>{
    await expect(page.locator('#scene')).toHaveValue('hbs',{timeout:20000})
    await expect(page.locator('#scene')).toBeEnabled({timeout:20000})
    await expect(monitors.locator('canvas:visible')).toHaveCount(2)
  }
  await page.goto('/desktop.html?studio')
  await ready()
  await expect(page.locator('#hide')).toBeHidden()
  await expect(page.locator('#startup')).toBeHidden()
  await expect(gain).toHaveValue('2.5')
  await expect(gain).toHaveAttribute('min','0.5')
  await expect(gain).toHaveAttribute('max','4')
  await gain.fill('3.1')
  await expect.poll(async()=>(await prefs()).gain).toBe(3.1)
  expect(await calls()).toBe(0)
  await page.locator('#view [data-value=camera]').click()
  await expect.poll(calls).toBe(1)
  await expect(page.locator('#camera')).toContainText('等待人脸',{timeout:15000})
  await gain.fill('3.4')
  await expect.poll(async()=>(await prefs()).gain).toBe(3.4)
  await page.reload()
  await ready()
  await expect(gain).toHaveValue('3.4')
  await expect(page.locator('#view [data-value=camera]')).toHaveAttribute('aria-pressed','false')
  expect(await calls()).toBe(1)

  // Wait for the fixed view to replace the last automatic frame before comparison.
  await page.locator('#view [data-value=fixed]').click()
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const pixels=(m:Locator)=>m.locator('canvas').evaluate(c=>(c as HTMLCanvasElement).toDataURL())
  const main=monitors.first(),side=monitors.last()
  const beforeMain=await pixels(main),beforeSide=await pixels(side)
  const box=(await side.boundingBox())!
  await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5)
  await page.mouse.down()
  await page.mouse.move(box.x+box.width*.65,box.y+box.height*.55,{steps:4})
  await page.mouse.up()
  await expect.poll(async()=>(await prefs()).positions.side?.x).toBeGreaterThan(10)
  await expect.poll(async()=>(await pixels(side))!==beforeSide).toBe(true)
  expect((await pixels(main))===beforeMain).toBe(true)
  await page.locator('#focus-preview').click()
  await expect(page.locator('#screens')).toHaveClass(/\bfocused\b/)
  await expect(page.locator('#screens .monitor:visible')).toHaveCount(1)
  await expect(side).toBeVisible()
  await expect(main.locator('canvas')).toHaveAttribute('width','1')
  const magnified=await pixels(side)
  await page.getByRole('button',{name:'预览操作说明'}).click()
  await expect(page.locator('#hint')).toContainText('返回总览')
  await expect(page.locator('#hint')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#hint')).toBeHidden()
  await expect(page.locator('#screens')).toHaveClass(/\bfocused\b/)
  await page.keyboard.press('Escape')
  await expect(page.locator('#screens')).not.toHaveClass(/\bfocused\b/)
  await expect(page.locator('#screens .monitor:visible')).toHaveCount(2)
  await expect.poll(()=>pixels(main).then(image=>image===beforeMain)).toBe(true)
  expect((await pixels(side))===magnified).toBe(true)

  // Long minimization releases preview buffers, not the pose, model or settings.
  const open=(value:boolean)=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('studio-open',{detail})),value)
  await open(false)
  await page.clock.fastForward(31000)
  await expect(monitors.locator('canvas[width="1"][height="1"]')).toHaveCount(2)
  await open(true)
  await expect.poll(()=>pixels(main).then(image=>image===beforeMain)).toBe(true)
  expect((await pixels(side))===magnified).toBe(true)

  await page.locator('#layout [data-value=span]').click()
  await expect(page.locator('#screens')).toHaveClass(/\bspan\b/)
  const boxes=async()=>[(await main.boundingBox())!,(await side.boundingBox())!]
  const [left,right]=await boxes()
  expect(Math.abs(left.x+left.width-right.x)).toBeLessThan(.1)
  expect(left.width/right.width).toBeCloseTo(302/215,2)
  expect(left.width/left.height).toBeCloseTo(1.6,3)
  expect(right.width/right.height).toBeCloseTo(.625,3)
  // Place the actor on the seam and pick it up on the opposite display.
  await main.click()
  await page.locator('#position-tools summary').click()
  await page.locator('#adjust-x').fill('50')
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  await page.screenshot({path:testInfo.outputPath('seam.png')})
  await page.mouse.move(right.x+10,left.y+left.height/2)
  await page.mouse.down()
  await page.mouse.move(right.x+30,left.y+left.height/2,{steps:3})
  await page.mouse.up()
  await expect.poll(async()=>(await prefs()).target).toBe('side')
  expect((await prefs()).positions['span:side'].x).toBeCloseTo(-50+2000/right.width,0)
  const openRig=page.locator('#open-rig'),offset=page.locator('#rig-offsetMm')
  const verticalOffset=async()=>{
    const [a,b]=await boxes()
    return (b.y-a.y)/b.height
  }
  await openRig.click()
  await expect(page.locator('#rig-screen')).toHaveValue('side')
  await offset.fill('25')
  await page.locator('#rig-save').click()
  await expect.poll(async()=>(await prefs()).tuning.side?.offsetMm).toBe(25)
  await expect.poll(verticalOffset).toBeCloseTo(25/344,3)
  const settings=page.getByRole('tab',{name:'设置',exact:true})
  await settings.click()
  await page.locator('#calibration summary').click()
  await expect(page.locator('#diagonal')).toHaveAttribute('placeholder','16.0')
  await page.locator('#diagonal').fill('14.5')
  await page.locator('#diagonal').press('Tab')
  await expect.poll(async()=>(await prefs()).tuning.side?.diagonalMm).toBeCloseTo(14.5*25.4)
  await page.reload()
  await ready()
  await settings.click()
  await page.locator('#calibration summary').click()
  await expect(page.locator('#diagonal')).toHaveValue('14.5')
  await page.locator('#auto-size').click()
  await expect(page.locator('#diagonal')).toHaveValue('')
  await expect.poll(async()=>(await prefs()).tuning).toEqual({side:{offsetMm:25}})
  await expect.poll(verticalOffset).toBeCloseTo(25/344,3)
  await openRig.click()
  await expect(offset).toHaveValue('25')
  await page.locator('#rig-reset').click()
  await expect(offset).toHaveValue('0')
  await page.locator('#rig-save').click()
  await expect.poll(async()=>(await prefs()).tuning).toEqual({})
  await expect.poll(verticalOffset).toBeCloseTo(0,3)
  await page.locator('#pause').click()
  await page.getByRole('button',{name:'应用为壁纸'}).click()
  const output=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('output')!))
  expect(output).toMatchObject({target:'wallpaper',paused:true,view:'fixed',playing:true})
  expect(errors).toEqual([])
})
