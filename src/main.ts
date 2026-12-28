import { WebGLRenderer } from 'three'
import { createViewportRenderer } from './core/render-topology.ts'
import type { EyeSample, Topology, Vec3 } from './core/types.ts'
import { defaults, fromQuery, viewingCenter, type Layout } from './adapters/layout.ts'
import { WebAdapter } from './adapters/web-flat.ts'
import { Tracking } from './eye/tracking.ts'
import { cameraGain, defaultCalibration, type Calibration } from './eye/eye-source.ts'
import { concertId, createWorld, sceneNames } from './scene/world.ts'
import { setupConcert } from './ui/concert.ts'
import { setupCalibration, setupJson } from './ui/panels.ts'
import { button, el, icon, initDom, input, message, range, storageGet, storageSet, toast } from './ui/dom.ts'
import { Windows } from './ui/windows.ts'
import { advance } from './scene/playback.ts'

initDom()
const stage = el('stage')
const canvas = el<HTMLCanvasElement>('view')
const query = new URLSearchParams(location.search)
const settings = fromQuery(query)
if (!query.has('mm')) settings.widthMm = Number(storageGet('mm')) || 0
let cal: Calibration = defaultCalibration
try {
  const saved = JSON.parse(storageGet('calibration') ?? 'null')
  if (saved && Array.isArray(saved.cameraAnchorMm)) cal = {...cal,...saved}
} catch { /* use defaults */ }

function fatal(err: unknown) {
  el('error').hidden = false
  el('error').textContent = '无法启动 3D 预览，请检查 WebGL 2 或硬件加速。'+message(err)
}

async function boot() {
  const renderer = new WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'})
  renderer.setClearColor(0x05091a)
  const renderTopology = createViewportRenderer(renderer)
  const world = createWorld()
  const tracking = new Tracking(canvas,cal)
  function setGain(gain:number) {
    tracking.calibration={...tracking.calibration,gain:cameraGain(gain)}
    range('gain',tracking.calibration.gain)
  }
  setGain(cal.gain)
  input('gain').oninput=()=>setGain(input('gain').valueAsNumber)
  input('gain').onchange=()=>storageSet('calibration',JSON.stringify(tracking.calibration))
  const savedSmoothing = Number(storageGet('smoothing') ?? 60)
  function setSmoothing(percent: number) {
    tracking.smoothing = percent/100
    range('smoothing',percent)
  }
  setSmoothing(savedSmoothing >= 0 && savedSmoothing <= 100 ? savedSmoothing : 60)
  input('smoothing').oninput = () => setSmoothing(input('smoothing').valueAsNumber)
  input('smoothing').onchange = () => storageSet('smoothing',input('smoothing').value)
  let distance = 500, quality = 1, width = 0, height = 0, ratio = 0
  let center: Vec3 = [0,0,500]
  let ownerViews = 0
  let paused = query.get('paused') === '1'
  let sceneId = Number(query.get('scene')) || 0
  if (!sceneNames[sceneId]) sceneId = 0
  let t = 0, last = 0
  const adapter = new WebAdapter(settings,stage,(w,h,dpr)=>{
    if (width === w && height === h && ratio === dpr) return
    width = w; height = h; ratio = dpr
    renderer.setPixelRatio(dpr)
    renderer.setSize(w,h,false)
    el('size').textContent = w+' × '+h
  },toast)
  await adapter.init()

  function refreshBorders(topo: Topology) {
    const borders = el('borders')
    borders.hidden = !input('edges').checked
    borders.replaceChildren()
    let total = 0
    for (const s of topo.surfaces) {
      if (s.owner && s.owner !== windows.owner) continue
      total++
      if (borders.hidden) continue
      const {x,y,w,h} = s.viewport
      const border = document.createElement('div')
      Object.assign(border.style,{left:x+'px',bottom:y+'px',width:w+'px',height:h+'px'})
      if (w > 50 && h > 26) {
        const info = document.createElement('span')
        info.textContent = s.id
        border.append(info)
      }
      borders.append(border)
    }
    ownerViews = total
  }

  function layoutChanged(topo = adapter.topology()) {
    const layout = adapter.custom || adapter.hasFoldReading ? null : settings.layout
    el('custom-tag').hidden = !!layout
    el('custom-tag').textContent = adapter.hasFoldReading ? '设备折角' : '已导入'
    for(const b of document.querySelectorAll<HTMLElement>('[data-layout]'))
      b.setAttribute('aria-pressed',String(b.dataset.layout === layout))
    el('layout-options').hidden = !layout || layout === 'flat'
    el('angle-row').hidden = layout !== 'hinge2' && layout !== 'hinge3'
    el('angle2-row').hidden = layout !== 'hinge3'
    el('grid-row').hidden = layout !== 'grid'
    input('count').valueAsNumber = settings.count
    range('angle',settings.angles[0])
    range('angle2',settings.angles[1])
    el('surfaces').textContent = String(topo.surfaces.length)
    center = viewingCenter(topo,distance)
    world.fit(topo)
    refreshBorders(topo)
    if (windows.session?.isLeader) windows.session.setLayout(adapter.custom ? topo : undefined)
  }

  const windows = new Windows(adapter,query,()=>queueMicrotask(()=>layoutChanged()))
  const leader=()=>!windows.session || windows.session.isLeader
  function togglePlayback() {
    if(!leader()) return
    const duration=sceneId===concertId ? world.concert.duration : 0
    if(paused && duration && t>=duration) t=0
    paused=!paused
    sceneChanged()
  }
  const concertUI = setupConcert(world.concert,()=>selectScene(concertId),leader,{
    seek(ms) {
      if (!leader()) return
      t=Math.max(0,Math.min(world.concert.duration,ms))
      if (t && t===world.concert.duration && !paused) { paused=true;sceneChanged() }
    },
    toggle:togglePlayback,paused:()=>paused,time:()=>t
  })
  adapter.subscribe(layoutChanged)
  layoutChanged()
  function configure() {
    try { adapter.configure(settings) } catch(err) { toast(err); return }
    const url = new URL(location.href)
    url.searchParams.set('topo',settings.layout === 'grid' ? 'grid'+settings.count : settings.layout)
    for(const [i,key] of ['angle','angle2'].entries()) {
      if (settings.layout==='hinge3' || settings.layout==='hinge2' && !i)
        url.searchParams.set(key,String(settings.angles[i]))
      else url.searchParams.delete(key)
    }
    if (url.searchParams.has('mm')) url.searchParams.set('mm',String(settings.widthMm))
    history.replaceState(null,'',url)
  }
  function updateMode() {
    el('gain-row').hidden = el('smoothing-row').hidden = tracking.mode !== 'camera'
    for (const b of document.querySelectorAll<HTMLElement>('[data-mode]'))
      b.setAttribute('aria-pressed',String(b.dataset.mode === tracking.mode))
    el('hint-text').textContent = {
      pointer: adapter.capabilities.touch ? '拖动改变视点' : '移动鼠标改变视点',
      auto:'自动移动视点',camera:'头部左右或上下平移改变视点',gyro:'转动设备改变视点'
    }[tracking.mode]
  }
  tracking.changed = updateMode
  tracking.error = err => toast(message(err)+'，已切换到备用视点')
  updateMode()
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-mode]'))
    b.onclick = () => void tracking.setMode(b.dataset.mode as EyeSample['source'])
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-layout]'))
    b.onclick = () => { settings.layout = b.dataset.layout as Layout; configure() }
  for (const [i,key] of ['angle','angle2'].entries()) input(key).oninput = () => {
    settings.angles[i] = input(key).valueAsNumber
    configure()
  }
  input('count').onchange = () => {
    settings.count = Math.min(4096,Math.max(1,Math.round(input('count').valueAsNumber || 4)))
    configure()
  }
  range('distance',distance)
  input('distance').oninput = () => {
    distance = input('distance').valueAsNumber
    range('distance',distance)
    center = viewingCenter(adapter.topology(),distance)
  }
  input('edges').onchange = () => refreshBorders(adapter.topology())
  input('info').onchange = () => { el('debug').hidden = !input('info').checked }
  setupCalibration(tracking,settings,()=>{ if (!adapter.custom) configure() })
  setupJson(adapter,settings)
  el('reset').onclick = () => {
    Object.assign(settings,{...defaults,angles:defaults.angles.slice(),widthMm:settings.widthMm})
    distance = 500
    setGain(defaultCalibration.gain)
    storageSet('calibration',JSON.stringify(tracking.calibration))
    setSmoothing(60)
    storageSet('smoothing','60')
    range('distance',distance)
    input('edges').checked = input('info').checked = false
    el('debug').hidden = true
    void tracking.setMode('pointer')
    tracking.reset()
    concertUI.reset()
    t = 0; paused = false
    configure()
    selectScene(0)
  }

  function sceneChanged() {
    el('scene-name').textContent = sceneNames[sceneId]
    concertUI.select(sceneId === concertId)
    Array.from(el('dots').children).forEach((dot,i)=>dot.classList.toggle('active',i===sceneId))
    el('live-text').textContent = paused ? '动画暂停' : '实时预览'
    el('live-text').parentElement!.classList.toggle('paused',paused)
    const pause = button('pause')
    pause.title = paused ? '播放动画' : '暂停动画'
    pause.setAttribute('aria-label',pause.title)
    pause.replaceChildren(icon(paused ? 'play' : 'pause'))
  }
  function selectScene(id: number) {
    if (id === concertId) t = 0
    sceneId = id
    const url = new URL(location.href)
    url.searchParams.set('scene',String(sceneId))
    history.replaceState(null,'',url)
    sceneChanged()
  }
  const step = (dir: number) => selectScene((sceneId+dir+sceneNames.length)%sceneNames.length)
  el('prev').onclick = () => step(-1)
  el('next').onclick = () => step(1)
  el('pause').onclick = togglePlayback
  sceneChanged()
  const fullscreenChange = () => {
    const full = !!document.fullscreenElement || stage.classList.contains('full')
    const btn = button('fullscreen')
    btn.replaceChildren(icon(full ? 'shrink' : 'expand'))
    btn.title = full ? '退出全屏' : '全屏'
    btn.setAttribute('aria-label',btn.title)
    if (!full) stage.classList.remove('clean')
    adapter.measure()
  }
  el('fullscreen').onclick = async () => {
    if (document.fullscreenElement) return document.exitFullscreen()
    if (stage.requestFullscreen && !stage.classList.contains('full')) {
      try { await stage.requestFullscreen(); return } catch { /* use the viewport */ }
    }
    stage.classList.toggle('full')
    fullscreenChange()
  }
  document.addEventListener('fullscreenchange',fullscreenChange)
  document.addEventListener('keydown',e=>{
    if (e.defaultPrevented || document.querySelector('dialog[open]') || e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key==='Escape' && stage.classList.contains('full')) el('fullscreen').click()
    if (e.key==='ArrowLeft') button('prev').click()
    if (e.key==='ArrowRight') button('next').click()
    if (e.key.toLowerCase()==='f') el('fullscreen').click()
    if (e.key.toLowerCase()==='h') stage.classList.toggle('clean')
    if (e.code==='Space' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); button('pause').click() }
  })
  if (query.has('clean')) stage.classList.add('clean')
  canvas.addEventListener('webglcontextlost',e => { e.preventDefault(); toast('正在恢复图形上下文') })
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden) { adapter.measure(); last = 0 }
  })
  window.addEventListener('pagehide',()=>{ if (tracking.mode === 'camera') void tracking.setMode('pointer') })

  let frames = 0, start = 0, slow = 0, fast = 0
  let portrait = false
  let stalledFrames = 0
  const historyFps: number[] = []
  let lastNotice = ''
  function frame(now: number) {
    const dt = last ? Math.max(0,now-last) : 0
    stalledFrames = dt > 400 ? stalledFrames+1 : 0
    last = now
    const fineLines = sceneId === concertId && !!world.concert.player?.cel && world.concert.cel && !adapter.custom
    if (fineLines !== portrait) {
      portrait = fineLines
      // Model decoding and shader compilation should not set the steady-state resolution.
      quality = 1
      frames = slow = fast = 0
      start = 0
      adapter.setQuality(quality,portrait)
    }
    if (!paused && sceneId!==concertId) t+=dt
    else if(!paused && world.concert.player && leader()) {
      const {duration,rate,repeat}=world.concert
      t=advance(t,dt,duration,rate,repeat)
      if (duration && !repeat && t>=duration) { paused=true;sceneChanged() }
    }
    const topo = adapter.topology()
    const sample = tracking.sample(now,center)
    const {motion,depth,size,turn,position,player,cel,rate,repeat,background,profile,duration} = world.concert
    const model = player?.source === 'file' ? undefined : player?.source
    const sync = windows.session?.frame({eye:sample.p,t,sceneId,topologyRevision:topo.revision,paused,
      stage:sceneId === concertId ? {motion,depth,size,turn,position,model,cel,rate,repeat,background,profile,duration} : undefined},now)
    const eye = sync?.eye ?? sample.p
    if (sync && sceneNames[sync.sceneId]) {
      t = sync.t
      if (paused !== sync.paused || sceneId !== sync.sceneId) {
        paused = sync.paused; sceneId = sync.sceneId
        sceneChanged()
      }
    }
    concertUI.sync(sync?.stage)
    if(sceneId===concertId) concertUI.tick()
    world.update(sceneId,t)
    const drawn = renderTopology(world.scene,topo,eye,windows.owner)
    const notice = !ownerViews ? '当前窗口没有分配的屏幕，请检查 owner'
      : !drawn ? '当前视点位于屏幕后方，请调整视点或折角'
      : stalledFrames >= 2 ? '画面刷新过慢，请将预览窗口切到前台' : tracking.status
    if (notice !== lastNotice) {
      lastNotice = notice
      el('notice').hidden = !notice
      el('notice').textContent = notice
    }
    frames++
    if (!start) start = now
    if (now-start >= 500) {
      const size = tracking.camera.dimensions
      adapter.camera = size && { ...size, hfovDeg:tracking.calibration.hfovDeg, mount:tracking.calibration.cameraAnchorMm }
      const fps = Math.round(frames*1000/(now-start))
      el('fps').textContent = String(fps)
      frames = 0; start = now
      historyFps.push(fps)
      if (historyFps.length>20) historyFps.shift()
      el('spark').querySelector('path')!.setAttribute('d',historyFps.map((v,i)=>
        (i?'L':'M')+(i*3.15)+' '+(18-Math.min(16,v/5))).join(' '))
      slow = fps < 38 ? slow+1 : 0
      fast = fps >= 56 ? fast+1 : 0
      if (!adapter.custom && (slow >= 4 || fast >= 14)) {
        const next = slow ? .75 : 1
        if (next !== quality) { quality = next; adapter.setQuality(quality) }
        slow = fast = 0
      }
    }
    if (now % 100 < dt || !dt) {
      for (const [i,id] of ['eye-x','eye-y','eye-z'].entries()) el(id).textContent = String(Math.round(eye[i]))
      if (!el('debug').hidden) el('debug').textContent = [
        'r'+topo.revision+'  '+drawn+'/'+topo.surfaces.length+'  DPR '+ratio.toFixed(2),
        sample.source+'  '+sample.confidence.toFixed(2)+'  '+dt.toFixed(1)+' ms/frame',
        'track '+tracking.camera.latency.toFixed(1)+' ms  age '+Math.max(0,now-sample.tMs).toFixed(0)+' ms',
        'eye '+eye.map(v=>v.toFixed(1)).join('  ')+' mm'
      ].join('\n')
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

boot().catch(fatal)
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('/sw.js').catch(()=>toast('离线缓存不可用'))
