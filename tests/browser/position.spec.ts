import {test,expect,type Locator} from '@playwright/test'
import {existsSync} from 'node:fs'

async function center(el:Locator) {
  const box=(await el.boundingBox())!
  return {x:box.x+box.width/2,y:box.y+box.height/2}
}

test('live desktop preview moves the performer independently, across the seam and back to centre',async({page,context},testInfo)=>{
  test.skip(process.env.EYECATCH_PREVIEW==='1' || !existsSync('.local/hbs-v6.glb'))
  test.setTimeout(75000)
  const errors:string[]=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto('/desktop.html?preview=dual')
  const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('desktop.preferences.2')??'{}'))
  const left=page.locator('.monitor').first(),right=page.locator('.monitor').last()
  await expect(page.locator('#running')).toContainText('运行中',{timeout:20000})
  await expect(page.locator('#scene')).toHaveValue('hbs')
  await page.locator('#view [data-value="fixed"]').click()
  await expect(page.locator('#view [data-value="fixed"]')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('#layout [data-value="each"]')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('#screens canvas:visible')).toHaveCount(2)
  await page.screenshot({path:testInfo.outputPath('dual.png')})
  // Compare actual rendered pixels. The selected display's badge changes colour.
  const pixels=(screen:Locator)=>screen.locator('canvas').evaluate(c=>(c as HTMLCanvasElement).toDataURL())
  const baseline=await pixels(left)
  const portrait=await pixels(right)
  async function popout() {
    const opened=page.waitForEvent('popup')
    await page.locator('#popout').click()
    return await opened
  }
  const monitor1=await popout()
  await expect(monitor1).toHaveTitle(/屏幕 1/)
  await page.bringToFront()
  const a=await center(left),b=await center(right)
  async function drag(start:typeof a,end:typeof a) {
    await page.mouse.move(start.x,start.y)
    await page.mouse.down()
    await page.mouse.move(end.x,end.y,{steps:5})
    await page.mouse.up()
  }
  await drag(b,{x:b.x+35,y:b.y+34})
  await expect.poll(async()=>(await prefs()).positions.side?.x).toBeGreaterThan(8)
  expect((await prefs()).positions.side.y).toBeLessThan(-5)
  await expect.poll(async()=>(await pixels(right))===portrait).toBe(false)
  expect((await pixels(left))===baseline).toBe(true)
  const monitor2=await popout()
  await expect(monitor2).toHaveTitle(/屏幕 2/)
  await page.bringToFront()
  const mirror=()=>monitor2.locator('canvas').evaluate(c=>(c as HTMLCanvasElement).toDataURL())
  await expect.poll(async()=>(await mirror())===(await pixels(right))).toBe(true)
  await page.screenshot({path:testInfo.outputPath('moved.png')})
  await page.locator('#position-tools summary').click()
  await page.locator('#adjust-x').fill('15')
  await page.locator('#adjust-y').fill('-8')
  await expect.poll(async()=>(await prefs()).positions.side).toEqual({x:15,y:-8})
  await expect.poll(async()=>(await mirror())===(await pixels(right))).toBe(true)
  await monitor1.close()
  await monitor2.close()
  await page.reload()
  await expect(page.locator('#running')).toContainText('运行中',{timeout:20000})
  await expect(page.locator('#adjust-x')).toHaveValue('15')
  await expect(page.locator('#adjust-y')).toHaveValue('-8')
  await page.locator('#center-actor').click()
  await expect.poll(async()=>(await prefs()).positions.side).toEqual({x:0,y:0})
  await page.locator('#layout [data-value=span]').click()
  await left.click()
  await expect(left).toHaveAttribute('aria-pressed','true')
  await drag(await center(left),await center(right))
  await expect(right).toHaveAttribute('aria-pressed','true')
  expect((await prefs()).target).toBe('side')
  await page.screenshot({path:testInfo.outputPath('span.png')})
  await page.locator('#layout [data-value=single]').click()
  await expect(left.locator('canvas')).toBeHidden()
  await expect(right.locator('canvas')).toBeVisible()
  await context.grantPermissions(['camera'])
  await page.locator('#view [data-value=camera]').click()
  await expect(page.locator('#camera')).toContainText('等待人脸',{timeout:15000})
  await page.locator('#adjust-deadband').fill('0.65')
  await page.locator('#recenter').click()
  await expect.poll(async()=>(await prefs()).deadband).toBe(.65)
  expect((await prefs()).view).not.toBe('camera')
  await page.locator('#view [data-value=fixed]').click()
  expect(errors).toEqual([])
})

test('a legacy span setup gets both characters once and keeps an explicit return to span',async({page})=>{
  test.skip(process.env.EYECATCH_PREVIEW==='1' || !existsSync('.local/hbs-v6.glb'))
  const start=async()=>{
    await page.goto('/desktop.html?preview=dual')
    await expect(page.locator('#running')).toContainText('运行中',{timeout:15000})
  }
  await start()
  await page.evaluate(()=>{
    const key='desktop.preferences.2'
    const old=JSON.parse(localStorage.getItem(key)!)
    delete old.positions
    delete old.deadband
    delete old.firstCharacter
    localStorage.setItem(key,JSON.stringify({...old,layout:'span',scene:1}))
  })
  await start()
  await expect(page.locator('#scene')).toHaveValue('1')
  await expect(page.locator('[data-value=span]')).toHaveAttribute('aria-pressed','true')
  await page.locator('#scene').selectOption('hbs')
  await expect(page.locator('[data-value=each]')).toHaveAttribute('aria-pressed','true')
  await page.locator('[data-value=span]').click()
  await start()
  await expect(page.locator('[data-value=span]')).toHaveAttribute('aria-pressed','true')
})
