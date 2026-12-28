import { test, expect, type Page } from '@playwright/test'

async function ready(page: Page, url='/') {
  await page.goto(url)
  await expect(page.locator('#fps')).toHaveText(/^\d+$/)
  await expect(page.locator('#error')).toBeHidden()
}

for (const topo of ['flat','hinge2','hinge3']) {
  test('WebGL golden '+topo,async ({page})=>{
    const errors: string[] = []
    page.on('console',m=>{ if(m.type()==='error') errors.push(m.text()) })
    page.on('pageerror',err=>errors.push(err.message))
    await ready(page,'/?topo='+topo+'&angle=116&paused=1&clean')
    await expect(page.locator('#view')).toHaveScreenshot(topo+'.png')
    expect(errors).toEqual([])
  })
}

test('a tiled view produces the same image as one continuous screen',async ({page})=>{
  await ready(page,'/?topo=grid12&paused=1&clean')
  await expect(page.locator('#view')).toHaveScreenshot('flat.png')
})

test('native hinge events, high DPR cap, fullscreen and keyboard controls',async ({browser})=>{
  const page = await browser.newPage({baseURL:'http://127.0.0.1:4197',viewport:{width:390,height:844},deviceScaleFactor:3,hasTouch:true})
  try {
    await ready(page)
    await page.locator('#fullscreen').click()
    await expect(page.locator('#size')).toHaveText('390 × 844')
    expect(await page.locator('#view').evaluate((c: HTMLCanvasElement)=>c.width)).toBeLessThanOrEqual(780)
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('eyecatch:fold',{
      detail:{angles:[90],creases:[{x:0,y:417,w:390,h:10}]}
    })))
    await expect(page.locator('#surfaces')).toHaveText('2')
    await expect(page.locator('#custom-tag')).toHaveText('设备折角')
    await page.keyboard.press('h')
    await expect(page.locator('.hud-top')).toBeHidden()
    await page.keyboard.press('f')
    await expect(page.locator('.hud-top')).toBeVisible()
  } finally { await page.close() }
})

test('changing screen count, fold angle, pointer, scenes, reset and viewport size',async ({page})=>{
  await ready(page,'/?topo=grid12')
  await expect(page.locator('#surfaces')).toHaveText('12')
  await page.locator('#edges').check()
  await expect(page.locator('#borders div')).toHaveCount(12)
  await page.locator('[data-layout=hinge3]').click()
  await page.locator('#angle').fill('90')
  await page.locator('#angle2').fill('180')
  await expect(page.locator('#borders div')).toHaveCount(3)
  await expect(page).toHaveURL(/angle=90&angle2=180/)
  await page.locator('[data-layout=flat]').click()
  await page.locator('#view').hover({position:{x:100,y:180}})
  await expect(page.locator('#eye-x')).toHaveText(/^-\d+/)
  await page.locator('#next').click()
  await expect(page.locator('#scene-name')).toHaveText('量子轨道')
  await page.locator('#next').click()
  await expect(page.locator('#scene-name')).toHaveText('深度网格')
  await page.locator('#reset').click()
  await expect(page.locator('#eye-x')).toHaveText('0')
  await expect(page.locator('#borders')).toBeHidden()
  for (const [width,height] of [[390,844],[844,390],[1280,720]]) {
    await page.setViewportSize({width,height})
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
    await expect.poll(()=>page.evaluate(()=>{
      const canvas=document.querySelector('canvas')!
      return canvas.width>0 && canvas.height>0 && Math.abs(canvas.width/canvas.height - canvas.clientWidth/canvas.clientHeight)<.01
    })).toBe(true)
  }
})

test('manual JSON validation, export, owner filtering and persistent calibration',async ({page})=>{
  await ready(page)
  await page.locator('#open-calibration').click()
  await page.locator('#deadband').fill('0.65')
  await page.locator('#cal-form .primary').click()
  await page.reload()
  await page.locator('#open-calibration').click()
  await expect(page.locator('#deadband')).toHaveValue('0.65')
  await page.keyboard.press('Escape')
  await page.locator('#open-json').click()
  await page.locator('#code').fill('{"surfaces":[]}')
  await page.locator('#json-form .primary').click()
  await expect(page.locator('#json-form .form-error')).toContainText('revision')
  await page.locator('#dual').click()
  const download = page.waitForEvent('download')
  await page.locator('#export').click()
  expect((await download).suggestedFilename()).toBe('eyecatch-topology.json')
  await page.locator('#json-form .primary').click()
  await expect(page.locator('#surfaces')).toHaveText('2')
  await page.locator('#edges').check()
  await expect(page.locator('#borders div')).toHaveCount(1)
  await expect(page.locator('#borders span')).toHaveText('s1')
})

test('camera denial automatically goes back to pointer',async ({page})=>{
  await page.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia = async ()=>{throw new DOMException('denied','NotAllowedError')}
  })
  await ready(page)
  await page.locator('[data-mode=camera]').click()
  await expect(page.locator('#toast')).toContainText('权限被拒绝')
  await expect(page.locator('[data-mode=pointer]')).toHaveAttribute('aria-pressed','true')
  await page.locator('#view').hover({position:{x:120,y:90}})
  await expect(page.locator('#eye-x')).toHaveText(/^-\d+/)
})

test('local MediaPipe worker processes a synthetic camera frame with no face',async ({page,context})=>{
  await context.grantPermissions(['camera'])
  const external: string[] = []
  page.on('request',req=>{if(req.url().startsWith('http') && !req.url().includes('127.0.0.1')) external.push(req.url())})
  await ready(page)
  await page.locator('#info').check()
  await page.locator('[data-mode=camera]').click()
  await expect(page.locator('#notice')).toContainText('等待人脸',{timeout:15000})
  await expect(page.locator('#debug')).toHaveText(/track [1-9]\d*\.\d ms/)
  expect(external).toEqual([])
  await expect(page.locator('#gain')).toHaveValue('2.5')
  await page.locator('#gain').fill('3.2')
  await expect(page.locator('#gain-row output')).toHaveText('3.2×')
  await expect(page.locator('#smoothing')).toHaveValue('60')
  await page.locator('#smoothing').fill('80')
  await expect(page.locator('#smoothing-row output')).toHaveText('80%')
  await expect(page.locator('[data-mode=camera]')).toHaveAttribute('aria-pressed','true')
  await page.locator('[data-mode=pointer]').click()
  await expect(page.locator('#notice')).toBeHidden()
  await expect(page.locator('#smoothing-row')).toBeHidden()
  await expect(page.locator('#gain-row')).toBeHidden()
  await page.reload()
  await expect(page.locator('#smoothing')).toHaveValue('80')
  await expect(page.locator('#gain')).toHaveValue('3.2')
})

test('two windows share layout, owner, scene and eye, then elect in under one second',async ({page,context})=>{
  await ready(page,'/?session=pair&owner=1')
  await page.locator('#open-json').click()
  await page.locator('#dual').click()
  await page.locator('#json-form .primary').click()
  const second = await context.newPage()
  await ready(second,'/?session=pair&owner=2')
  await expect(second.locator('#sync-title')).toHaveText('跟随窗口 · 2')
  await second.locator('#edges').check()
  await expect(second.locator('#borders span')).toHaveText('s2')
  await page.locator('#next').click()
  await page.locator('#pause').click()
  await expect(second.locator('#scene-name')).toHaveText('量子轨道')
  await expect(second.locator('#live-text')).toHaveText('动画暂停')
  await page.locator('#view').hover({position:{x:160,y:160}})
  await expect(second.locator('#eye-x')).toHaveText(/^-\d+/)
  await page.close()
  await expect(second.locator('#sync-title')).toHaveText('主窗口 · 1',{timeout:980})
  await second.locator('#next').click()
  await expect(second.locator('#scene-name')).toHaveText('深度网格')
})

test('WebSocket synchronizes two isolated browser contexts',async ({page,browser})=>{
  const other = await browser.newContext({baseURL:'http://127.0.0.1:4197'})
  const second = await other.newPage()
  try {
    for (const [index,client] of [page,second].entries()) {
      await ready(client)
      await client.locator('#open-session').click()
      await client.locator('#room').fill('isolated')
      await client.locator('#owner').fill(String(index+1))
      await client.locator('#relay').fill('ws://127.0.0.1:4198')
      await client.locator('#session-form .primary').click()
    }
    await expect(second.locator('#sync-title')).toHaveText('跟随窗口 · 2')
    await page.locator('#prev').click()
    await expect(second.locator('#show-concert')).toHaveClass(/active/)
    await page.locator('#prev').click()
    await expect(second.locator('#scene-name')).toHaveText('深度网格')
    await page.locator('#view').hover({position:{x:200,y:170}})
    await expect(second.locator('#eye-x')).toHaveText(/^-\d+/)
  } finally { await other.close() }
})

test('production PWA reloads offline',async ({page,context})=>{
  test.skip(process.env.EYECATCH_PREVIEW !== '1')
  await ready(page)
  await page.evaluate(async()=>{await navigator.serviceWorker.ready})
  await context.setOffline(true)
  await ready(page,'/?topo=grid7')
  await expect(page.locator('#surfaces')).toHaveText('7')
  await context.setOffline(false)
})

// The production offline cache would serve the real detector ahead of the
// synthetic landmark route. Keep the other tests (including offline) unchanged.
test.describe('synthetic landmarks',()=>{
  test.use({serviceWorkers:'block'})
  test('camera ignores moving irises, projected head width and turning, then follows translation at fixed depth',async({page,context})=>{
    await context.grantPermissions(['camera'])
    // Keep capture, worker, calibration, smoothing and render loop real. Substitute
    // only the incoming landmark detector, with no images or webcam recording.
    await page.route('**/vision/vision_bundle.mjs',route=>route.fulfill({contentType:'text/javascript',body:`
      const bus=new BroadcastChannel('bearing-test')
      let pose=0,count=0
      bus.onmessage=e=>{if(pose!==e.data){pose=e.data;count=0}}
      export const FilesetResolver={forVisionTasks:()=>({})}
      export const FaceLandmarker={createFromOptions:()=>({detectForVideo(){
        if(++count%18===0) bus.postMessage(pose)
        const face=[],u=pose===2 ? .41 : .5,d=pose ? .09 : 0,w=pose ? .056 : .125
        for(const [i,j,y] of [[127,356,.47],[234,454,.5],[93,323,.53]]) {
          const z=d/(2*Math.tan(65*Math.PI/360))
          face[i]={x:u-w/(1+d),y,z}
          face[j]={x:u+w/(1-d),y,z:-z}
        }
        face[468]={x:pose ? .64 : .45,y:.4,z:0}
        face[473]={x:pose ? .68 : .55,y:.4,z:0}
        return {faceLandmarks:[face]}
      }})}
    `}))
    await ready(page)
    await page.locator('[data-mode=camera]').click()
    await expect(page.locator('#notice')).toBeHidden({timeout:10000})
    const pose=(n:number)=>page.evaluate(n=>new Promise<void>(resolve=>{
      const bus=new BroadcastChannel('bearing-test')
      bus.onmessage=e=>{
        if(e.data===n){bus.close();resolve()}
        else bus.postMessage(n)
      }
      bus.postMessage(n)
    }),n)
    await pose(0)
    await pose(1)
    await expect(page.locator('#eye-z')).toHaveText('500')
    await expect(page.locator('#eye-x')).toHaveText('0')
    await expect(page.locator('#eye-y')).toHaveText('0')
    await pose(2)
    await expect.poll(async()=>Number(await page.locator('#eye-x').textContent())).toBeGreaterThan(120)
    await expect(page.locator('#eye-z')).toHaveText('500')
    await page.locator('#gain').fill('1')
    await expect(page.locator('#eye-x')).toHaveText('53')
    await expect(page.locator('#eye-z')).toHaveText('500')
    await page.locator('#distance').fill('650')
    await expect(page.locator('#eye-z')).toHaveText('650')
    await expect.poll(async()=>Number(await page.locator('#eye-x').textContent())).toBeGreaterThan(60)
  })
})
