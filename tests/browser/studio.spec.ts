import { test,expect, type Page } from '@playwright/test'
import { readFileSync,existsSync } from 'node:fs'
import { zipSync,unzipSync } from 'fflate'

function file(name:string,bytes:string|Uint8Array) {
  return {name,mimeType:'application/octet-stream',buffer:Buffer.from(bytes)}
}
function checkErrors(page:Page) {
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text().slice(0,200))})
  return errors
}

test('studio profiles export only rendering and leave the separate scenery selection intact',async({page})=>{
  test.skip(!existsSync('.local/hbs-v6.glb'))
  const errors=checkErrors(page)
  await page.goto('/?scene=3&model=hbs&paused=1')
  const background=page.locator('#background')
  await page.locator('#show-scenery').click({timeout:20000})
  await expect(page.locator('#scenery-module')).toBeVisible()
  await background.selectOption('plain')
  await expect(page).toHaveURL(/background=plain/)
  await page.locator('#show-render').click()
  await expect(background).toBeHidden()
  await page.locator('#tone-hair').fill('31')
  const saving=page.waitForEvent('download')
  await page.locator('#save-profile').click()
  const download=await saving
  const profile=JSON.parse(readFileSync(await download.path(),'utf8'))
  expect(profile).toMatchObject({hair:31,version:2})
  expect(profile).not.toHaveProperty('background')
  await page.locator('#reset-profile').click()
  await expect(page.locator('#tone-hair')).toHaveValue('62')
  await expect(background).toHaveValue('plain')
  await page.locator('#profile-file').setInputFiles(file('look.json',JSON.stringify(profile)))
  await expect(page.locator('#tone-hair')).toHaveValue('31')
  await expect(background).toHaveValue('plain')
  const legacy={...profile,version:1,background:'stage',hair:37}
  await page.locator('#profile-file').setInputFiles(file('legacy.json',JSON.stringify(legacy)))
  await expect(page.locator('#tone-hair')).toHaveValue('37')
  await expect(background).toHaveValue('plain')
  await page.locator('#profile-file').setInputFiles(file('bad.json','{"version":2}'))
  await expect(page.locator('#toast')).toContainText('EyeCatch')
  await expect(page.locator('#tone-hair')).toHaveValue('37')
  await page.locator('#show-concert').click()
  await expect(page.locator('#render-module')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(page.locator('#concert-panel')).toBeHidden()
  for(const [width,height] of [[390,844],[588,370],[320,560]]) {
    await page.setViewportSize({width,height})
    await expect(page.locator('#fullscreen')).toBeVisible()
    const full=(await page.locator('#fullscreen').boundingBox())!
    const label=(await page.locator('.scenes').boundingBox())!
    expect(full.x).toBeGreaterThan(label.x+label.width)
    const dock=(await page.locator('#dock').boundingBox())!
    expect(dock.x).toBeGreaterThanOrEqual(0)
    expect(dock.x+dock.width).toBeLessThanOrEqual(width)
    await page.locator('#show-render').click()
    await page.locator('#tone-exposure').fill('55')
    await page.locator('#close-concert').click()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  expect(errors).toEqual([])
})

test('scrub, hold last pose, replay and loop at a chosen rate',async({page})=>{
  test.skip(!existsSync('.local/performer.vrm'))
  const errors=checkErrors(page)
  await page.goto('/?scene=3&model=vrm&paused=1')
  await page.locator('#show-motion').click({timeout:20000})
  const seek=page.locator('#seek'), state=page.locator('#play-status')
  await expect(seek).toHaveAttribute('max','16000')
  await seek.fill('4800')
  await expect(page.locator('#current-time')).toHaveText('0:04.8')
  await page.locator('#motion-file').setInputFiles(file('bad.vrma','?'))
  await expect(page.locator('#toast')).toContainText('VRMA')
  await expect(seek).toHaveValue('4800')
  await page.locator('#loop').click()
  await page.locator('#rate').selectOption('2×')
  await seek.fill('15700')
  await page.locator('#play-motion').click()
  await expect(state).toHaveText('已结束')
  await expect(seek).toHaveValue('16000')
  await page.getByRole('button',{name:'重新播放'}).click()
  await expect(state).toHaveText('播放中')
  await page.locator('#loop').click()
  await expect(page.locator('#loop')).toHaveAttribute('aria-pressed','true')
  await seek.fill('15900')
  await expect.poll(async()=>Number(await seek.inputValue())).toBeLessThan(8000)
  await expect(state).toHaveText('播放中')
  await page.locator('#play-motion').click()
  await page.locator('#restart').click()
  await expect(state).toHaveText('已暂停')
  await expect(seek).toHaveValue('0')
  expect(errors).toEqual([])
})

// Two identical samples are enough to verify the transport without adding a dance.
const pose=String.raw`HIERARCHY
ROOT Hips
{
  OFFSET 0 0 0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine
  {
    OFFSET 0 1 0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT Head
    {
      OFFSET 0 1 0
      CHANNELS 3 Zrotation Xrotation Yrotation
      End Site
      {
        OFFSET 0 1 0
      }
    }
  }
}
MOTION
Frames: 2
Frame Time: 0.5
0 0 0 0 0 0 0 0 0 0 0 0
0 0 0 0 0 0 0 0 0 0 0 0
`
test('VRM 0.x and BVH rotation import, then VRMA',async({page})=>{
  test.setTimeout(60000)
  const path='.local/legacy-vrm.zip'
  test.skip(!existsSync(path))
  const errors=checkErrors(page)
  const [vrm]=Object.values(unzipSync(readFileSync(path),{filter:e=>e.name.endsWith('vrm0.0.vrm')}))
  await page.route('**/__eyecatch/models.json',route=>route.fulfill({json:{hbs:false,vrm:false}}))
  await page.goto('/?scene=3&paused=1')
  await expect(page.locator('#pick-model')).toBeVisible()
  await page.locator('#actor-file').setInputFiles(file('legacy.vrm',vrm))
  await expect(page.locator('#artist-credit')).toContainText('VRM 0.x',{timeout:20000})
  await page.locator('#motion-file').setInputFiles(file('rest.bvh',pose))
  await expect(page.locator('#motion')).toHaveValue('4')
  await expect(page.locator('#seek')).toHaveAttribute('max','500')
  await page.locator('#seek').fill('211')
  await page.locator('#motion-file').setInputFiles(file('bad.bvh','broken'))
  await expect(page.locator('#toast')).toContainText('BVH')
  await expect(page.locator('#seek')).toHaveValue('211')
  await page.locator('#motion-file').setInputFiles('public/motions/idle.vrma')
  await expect(page.locator('#motion option:checked')).toHaveText('idle.vrma')
  await expect(page.locator('#seek')).toHaveValue('0')
  expect(errors).toEqual([])
})

test('HBS PMX keeps its skeleton, matches the local palette and accepts a VMD pose',async({page})=>{
  test.setTimeout(90000)
  const path='.local/hbs-v6.zip'
  test.skip(!existsSync(path) || !existsSync('.local/hbs-v6.glb'))
  const errors=checkErrors(page)
  await page.goto('/?scene=3&model=hbs&paused=1')
  await expect(page.locator('#scene-name')).toHaveText('初音 V6',{timeout:20000})
  await page.locator('#actor-file').setInputFiles(path)
  await expect(page.locator('#artist-credit')).toContainText('PMX',{timeout:45000})
  await page.locator('#show-render').click()
  await expect(page.locator('#artist-look')).toBeVisible()
  await expect(page.locator('#artist-look')).toHaveValue('cel')
  await page.locator('#show-motion').click()
  await expect(page.locator('#motion-formats')).toContainText('VMD')
  // Bind-pose timestamps at 0 and 1s on センター (Shift-JIS).
  const data=Buffer.alloc(54+111*2+16)
  data.write('Vocaloid Motion Data 0002')
  data.writeUInt32LE(2,50)
  for(const i of [0,1]) {
    const base=54+i*111
    data.set([0x83,0x5a,0x83,0x93,0x83,0x5e,0x81,0x5b],base)
    data.writeUInt32LE(i*30,base+15)
    data.writeFloatLE(1,base+43)
  }
  await page.locator('#motion-file').setInputFiles(file('bind.vmd',data))
  await expect(page.locator('#motion-label')).toHaveText('bind.vmd')
  await expect(page.locator('#seek')).toHaveAttribute('max','1000')
  await page.locator('#seek').fill('582')
  await page.locator('#motion-file').setInputFiles(file('bad.vmd','invalid'))
  await expect(page.locator('#toast')).toContainText('VMD')
  await expect(page.locator('#seek')).toHaveValue('582')
  await page.locator('#view').screenshot()
  expect(errors).toEqual([])
})

test('glTF with relative data, clip selection and no external dependency fetches',async({page})=>{
  const requests:string[]=[]
  page.on('request',request=>{if(request.url().startsWith('https:')) requests.push(request.url())})
  await page.route('**/__eyecatch/models.json',route=>route.fulfill({json:{hbs:false,vrm:false}}))
  await page.goto('/?scene=3&paused=1')
  await expect(page.locator('#pick-model')).toBeVisible()
  const positions=Buffer.from(new Float32Array([-1,0,0, 1,0,0, 0,1,0, 0,1, 0,0,0, 0,0,0]).buffer)
  const model={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    buffers:[{uri:'../data.bin',byteLength:positions.length}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:8},{buffer:0,byteOffset:44,byteLength:24}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,1,0]},
      {bufferView:1,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},
      {bufferView:2,componentType:5126,count:2,type:'VEC3'}],
    animations:['Pose A','Pose B'].map(name=>({name,samplers:[{input:1,output:2}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}))}
  const zip=zipSync({'object/triangle.gltf':Buffer.from(JSON.stringify(model)),'data.bin':positions})
  await page.locator('#actor-file').setInputFiles(file('pack.zip',zip))
  await expect(page.locator('#motion-label')).toHaveText('Pose A')
  await page.locator('#show-motion').click()
  await page.locator('#motion').selectOption('1')
  await expect(page.locator('#motion-label')).toHaveText('Pose B')
  model.buffers[0].uri='https://example.org/offsite.bin'
  await page.locator('#actor-file').setInputFiles(file('bad.gltf',JSON.stringify(model)))
  await expect(page.locator('#toast')).toContainText('缺少资源')
  await expect(page.locator('#motion-label')).toHaveText('Pose B')
  expect(requests).toEqual([])
})
