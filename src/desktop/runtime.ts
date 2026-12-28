import {GridHelper,MathUtils,Scene,Vector3,WebGLRenderer} from 'three'
import {createViewportRenderer} from '../core/render-topology.ts'
import type {Surface,Vec3} from '../core/types.ts'
import {Tracking} from '../eye/tracking.ts'
import {cameraGain} from '../eye/eye-source.ts'
import {concertId,createWorld,sceneNames} from '../scene/world.ts'
import {keys} from '../scene/render-profile.ts'
import {advance,speeds} from '../scene/playback.ts'
import {modes,settings,type Dynamics} from '../scene/secondary-motion.ts'
import {offlineBakes,type PhysicsInfo} from '../scene/pose-cache.ts'
import {Cadence,rates,refreshRate} from './cadence.ts'
import {flatPoint,preferences,storageKey} from './preferences.ts'
import {workspace} from './workspace.ts'
import {changed,models} from './library.ts'
import {thumbnails} from './thumbnails.ts'
import {previewPlane} from './preview-plane.ts'
import {isPosition,type Position} from '../scene/position.ts'
import * as native from './bridge.ts'
import {type Host,type Model,type Preferences,type Status} from './bridge.ts'
import {desktopLayout,positionKey,renderScale,savedTuning,surfacePoint} from './layout.ts'
import {backdropSize,defaultViewer,invalidPlane,savedViewer,viewerAt,viewerMotion,viewerPoint} from './viewer.ts'
import {filmPoint,portraitCamera,viewAngles} from './orbit.ts'

function describe(e:unknown) { return e instanceof Error ? e.message : String(e) }
interface WallpaperPort {
  send:typeof native.send
  connect:typeof native.connect
  present?:(canvas:HTMLCanvasElement,layout:ReturnType<typeof desktopLayout>)=>void
  releasePreview?:()=>void
  animate?:(frame:FrameRequestCallback)=>void
}
export function startRenderer(canvas:HTMLCanvasElement,{send,connect,present,releasePreview,animate}:WallpaperPort=native) {
  function notice(error:unknown) {send({type:'notice',message:describe(error)})}
  function fail(error:unknown) {send({type:'failure',message:describe(error)})}
  const renderer=new WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'low-power'})
  const clearColor=0x05091a
  renderer.setClearColor(clearColor)
  const world=createWorld(),stage=world.concert
  const rig=portraitCamera(),focus=new Vector3()
  const guides=new Scene()
  const focusOffset={x:0,y:0}
  const render=createViewportRenderer(renderer,(scene,camera,view)=>{
    rig.startPanel(camera,physicalEye)
    if(prefs.scene!==concertId || !stage.player) {
      rig.background(camera,lastEye)
      renderer.render(scene,camera)
    } else {
      const {placement,scenery}=stage
      const background=scene.background,stars=world.stars.visible
      // The plain studio has no scenery. Three clears its solid background
      // when drawing the performer and floor, including the depth buffer.
      const plain=stage.background==='plain' && !stage.environment
      try {
        if(!plain) {
          rig.background(camera,lastEye)
          placement.visible=false
          renderer.render(scene,camera)
          placement.visible=true
          scenery.visible=world.stars.visible=false
          scene.background=null
          renderer.clearDepth()
        }
        // A single orbit spans both sides. Dragging only moves the portrait.
        const anchor=sharedAnchor??actorAnchor(view)
        rig.portrait(camera,{x:anchor.x-focusOffset.x,y:anchor.y-focusOffset.y})
        renderer.render(scene,camera)
      } finally {
        placement.visible=scenery.visible=true
        world.stars.visible=stars
        scene.background=background
        if(plain) renderer.setClearColor(clearColor)
      }
    }
    if(grid?.visible) {
      rig.background(camera,physicalEye)
      renderer.render(guides,camera)
    }
  })
  let grid:GridHelper|undefined
  const tracking=new Tracking(canvas)
  tracking.camera.adaptive=true
  const prefs=preferences()
  if(!prefs.physics || !modes.includes(prefs.physics)) prefs.physics='auto'
  let physics:PhysicsInfo|undefined
  async function preparePhysics(rebuild?:Dynamics) {
    const player=stage.player
    physics=undefined
    if(!player || !player.format || prefs.motion<0 || prefs.scene!==concertId) return
    busy=true
    stage.motion=assets.clipIndex()
    await player.preparePhysics(prefs.physics??'auto',rebuild,value=>{
      physics=value
      status()
      if(value.state==='error') notice(value.message)
      if(value.state==='memory') notice('未能写入缓存，当前仅在内存中播放')
    },prefs.motion)
    last=0
  }
  let dragging:{id:string,point:Position,flat?:Position}|undefined
  let sharedAnchor:Position|undefined
  let angles={yaw:0,pitch:0},gain=prefs.gain
  let host:Host,layout:ReturnType<typeof desktopLayout>
  let output:typeof layout,focusId='',releaseTimer=0,parked=false
  function selectViews() {
    // Keep the calibration, pixel grid and portrait anchor of the entire wall.
    // A magnified preview needs only its visible viewport and canvas copy.
    const surfaces=layout.topology.surfaces.filter(s=>s.id===focusId)
    output=focusId && surfaces.length && layout.assigned.length>1 ?
      {...layout,assigned:layout.assigned.filter(s=>s.id===focusId),topology:{...layout.topology,surfaces}} : layout
  }
  let initialized=false,busy=false,playing=true,dirty=true,reportSize=true
  const assets=workspace(world,prefs,()=>host,notice)
  const clock=new Cadence(),previewFrames=thumbnails(send)
  let vsync=60,pendingHost:Host|undefined
  let t=0,elapsed=0,last=0,frames=0,epoch=0,fps=0,previewAt=0,progressAt=0,previewLast=0
  let suspended=false,activeView=''
  let draft:Pick<Preferences,'tuning'|'viewer'|'gain'>|undefined
  let center:Vec3=[0,0,500],lastEye=center,physicalEye=center
  let constrain=viewerMotion([],center)
  let constrainSeat=viewerMotion([],center,1)
  let buffer='',singleId:string|undefined
  const spanning=()=>!!draft || prefs.layout==='span'
  let saved=''
  function persist() {
    // Never acquire the camera just because Windows started the wallpaper.
    try {
      const data=JSON.stringify({...prefs,view:prefs.view==='camera'?'auto':prefs.view})
      if(saved!==data) {localStorage.setItem(storageKey,data);saved=data}
    }
    catch {notice('无法保存偏好设置')}
  }
  function status() {
    const player=stage.player
    const message:Status={type:'status',prefs,busy,playing,physics,cel:!!player?.cel,
      name:player?.name??'',choices:assets.choices(),format:player?.format,duration:stage.duration}
    send(message)
  }
  function arrange() {
    dragging=undefined
    // Moving a character between monitors must not re-anchor the background.
    const span=spanning(),settings=draft??prefs
    layout=desktopLayout(host.displays,span?'span':prefs.layout,span?'':prefs.target,settings.tuning)
    center=span?viewerPoint(settings.viewer,layout.scale):[0,0,500]
    if(span && invalidPlane(layout.topology.surfaces,center,layout.scale)!==-1) {
      // Hot-plugging can change which screen is primary or adjacent.
      layout=desktopLayout(host.displays,'span','')
      center=viewerPoint(defaultViewer,layout.scale)
      notice('显示器布局已变化，暂用平面投影。请重新校准屏幕。')
    }
    vsync=refreshRate(layout.assigned)
    selectViews()
    clock.set(refreshRate(layout.assigned,prefs.fps))
    previewFrames.reset()
    const {bounds,anchor,topology}=layout
    constrain=viewerMotion(topology.surfaces,center)
    constrainSeat=viewerMotion(topology.surfaces,center,layout.scale)
    lastEye=physicalEye=center
    const single=!span && prefs.layout==='single'?anchor.id:''
    if(single!==singleId) send({type:'arrange',single,smart:prefs.smart})
    singleId=single
    const max=Math.min(renderer.capabilities.maxTextureSize,renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE))
    const ratio=renderScale(bounds.w,bounds.h,prefs.quality,max)*(present && prefs.quality!=='native' ? .5 : 1)
    const size=[bounds.w,bounds.h,ratio].join(',')
    if(!parked && size!==buffer) {
      renderer.setDrawingBufferSize(bounds.w,bounds.h,ratio)
      buffer=size
    }
    world.fit(layout.fit)
    // Extend scenery to cover the farthest edge, without changing portrait scale.
    const points=topology.surfaces.flatMap(s=>s.corners)
    const k=stage.group.scale.x
    const behind=Math.min(0,...points.map(p=>p[2]))
    const coverage=backdropSize(topology.surfaces,center,behind-370*k-70)
    stage.fitBackdrop(coverage.width/k,coverage.height/k,behind)
    dirty=true
    reportSize=!draft
    previewAt=0
  }
  function camera() {
    // The physical viewer is measured at 1x. Gain belongs to the virtual
    // camera only and must not exaggerate the panel's warp a second time.
    if(tracking.calibration.deadbandDeg!==prefs.deadband || tracking.calibration.gain!==1)
      tracking.calibration={...tracking.calibration,deadbandDeg:prefs.deadband,gain:1}
    if(tracking.calibration.hfovDeg!==prefs.hfov)
      tracking.reset({...tracking.calibration,hfovDeg:prefs.hfov})
    const mode=!suspended && prefs.view==='camera'?'camera':'pointer'
    if(activeView!==mode) {
      activeView=mode
      void tracking.setMode(mode)
    }
    tracking.smoothing=prefs.smoothing/100
  }
  tracking.error=err=>{
    notice(describe(err)+'，已切换到自动视点')
    prefs.view='auto'
    activeView='pointer'
    status()
    persist()
  }
  function apply() {
    Object.assign(stage,{size:prefs.size,depth:prefs.depth,turn:prefs.turn,background:prefs.background,profile:prefs.profile,
      rate:prefs.rate,repeat:prefs.repeat,motion:assets.clipIndex()})
    camera()
    dirty=true
    progressAt=previewAt=0
    status()
  }
  async function init() {
    busy=true
    status()
    try {
      await assets.restore()
      await preparePhysics()
      const resume=host.resume
      if(resume) {
        stage.motion=assets.clipIndex()
        t=prefs.scene===concertId && stage.duration?Math.min(resume.time,stage.duration):resume.time
        elapsed=resume.elapsed
        playing=resume.playing
        prefs.view=resume.view
      }
      arrange()
      persist()
      busy=false
      apply()
      initialized=true
      // A hidden WebView may have no animation frames until it becomes visible.
      draw(performance.now())
      if(animate) animate(frame)
      else wake()
      flushLibrary()
    } catch(e) {fail(e)}
  }

  function spanTarget() {
    if(prefs.layout==='span' || prefs.scene!==concertId) return prefs.target
    return prefs.spanPoint?.id??(prefs.positions[positionKey('span',prefs.target)]?prefs.target:'')
  }
  async function change(key:string,value:unknown) {
    if(!initialized || busy) return
    if(key==='home' && prefs.scene===concertId) {
      let id=layout.assigned.find(s=>s.id===prefs.target)?.id??layout.anchor.id
      let point={x:0,y:0}
      if(prefs.layout==='span') {
        // Work in the actual calibrated rendering plane, independent of the
        // preview zoom, selected display, head motion and Windows DPI.
        const plane=previewPlane(layout.topology.surfaces,center,1000,1000)
        const result=plane.home(layout.assigned.findIndex(s=>s.primary))
        id=layout.assigned[result.index].id
        point=result.point
        prefs.spanPoint={id,x:result.flat.x/layout.scale,y:result.flat.y/layout.scale}
      }
      prefs.positions[positionKey(prefs.layout,id)]=point
      prefs.target=id
      dragging=undefined
      persist();apply();wake()
      return
    }
    if(key==='rig') {
      if(!value || typeof value!=='object') return
      const data=value as Record<string,unknown>
      const next={tuning:savedTuning(data.tuning),viewer:savedViewer(data.viewer),gain:cameraGain(data.gain)}
      if(data.mode==='save') {
        Object.assign(prefs,next,{layout:'span',firstCharacter:false,target:spanTarget()})
        persist()
      }
      draft=data.mode==='preview'?next:undefined
      arrange()
      if(draft && data.grid===true) {
        // A shared grid in the plane of the primary display. Render last so
        // the face and the scenery cannot obscure the seam during alignment.
        if(!grid) {
          grid=new GridHelper(120,120,0x1d4ed8,0x1386b2)
          grid.rotation.x=Math.PI/2
          grid.renderOrder=1000
          Object.assign(grid.material,{transparent:true,opacity:.82,depthTest:false,depthWrite:false})
          guides.add(grid)
        }
        grid.scale.setScalar(Math.max(25*layout.scale,8))
        grid.visible=true
      } else if(grid) grid.visible=false
      camera()
      if(!draft) status()
      wake()
      return
    }
    if(key==='output' && host.canWallpaper) {
      persist()
      send({type:'output',target:host.studio?'wallpaper':'studio',time:t,elapsed,playing,paused:host.paused,view:prefs.view})
      return
    }
    if(key==='drag' || key==='position') {
      if(prefs.scene!==concertId || !value || typeof value!=='object') return
      const {id,point,flat}=value as {id:string,point:unknown,flat?:unknown}
      if(!isPosition(point) || !layout.assigned.some(s=>s.id===id)) return
      const plane=prefs.layout==='span' && flatPoint(flat)?{id,x:flat.x,y:flat.y}:undefined
      if(key==='drag') {
        dragging={id,point,flat:plane}
        dirty=true
        previewAt=previewLast+65
        wake()
        return
      }
      prefs.target=id
      if(prefs.layout==='span') prefs.spanPoint=plane
      prefs.positions[positionKey(prefs.layout,id)]={x:point.x,y:point.y}
    }
    dragging=undefined
    const n=Number(value)
    try {
      switch(key) {
        case 'scene':
          if(typeof value==='string' && models(host).some(([id])=>id===value)) {
            if(!stage.player || prefs.model!==value) {
              busy=true;status()
              await assets.model(value as Model)
              await preparePhysics()
            } else prefs.scene=concertId
          } else if(Number.isInteger(n) && n>=0 && n<concertId) prefs.scene=n
          t=0
          playing=true
          arrange()
          break
        case 'layout': if(value==='each'||value==='single'||value==='span') {
          prefs.firstCharacter=false
          if(value==='span') prefs.target=spanTarget()
          prefs.layout=value
          arrange()
        } break
        case 'target': if(host.displays.some(s=>s.id===value)) {
          prefs.target=String(value)
          if(prefs.layout==='span') prefs.spanPoint=undefined
          if(prefs.layout==='single' || prefs.scene!==concertId) arrange()
        } break
        case 'position': case 'cancelDrag': break
        case 'tuning': {
          if(!value || typeof value!=='object') return
          const {id}=value as {id:unknown}
          if(typeof id!=='string' || !host.displays.some(s=>s.id===id)) return
          prefs.tuning=savedTuning({...prefs.tuning,[id]:value})
          if(prefs.layout==='span') arrange()
          break
        }
        case 'recenter': tracking.reset();break
        case 'quality': if(value==='low'||value==='balanced'||value==='native') {prefs.quality=value;arrange()} break
        case 'view': if(value==='fixed'||value==='auto'||value==='camera') prefs.view=value;break
        case 'smart': prefs.smart=!!value;send({type:'arrange',single:prefs.layout==='single'?layout.anchor.id:'',smart:prefs.smart});break
        case 'fps': {
          const fps=rates.find(rate=>String(rate)===String(value))
          if(fps) {prefs.fps=fps;clock.set(refreshRate(layout.assigned,fps))}
          break
        }
        case 'turn': if(n>=-180 && n<=180) prefs.turn=n;break
        case 'depth': if(n>=-70 && n<=60) prefs.depth=n;break
        case 'size': if(n>=.65 && n<=3.6) prefs.size=n;break
        case 'smoothing': if(n>=0 && n<=100) prefs.smoothing=n;break
        case 'gain': if(n>=.5 && n<=4) prefs.gain=n;break
        case 'deadband': if(n>=0 && n<=2) prefs.deadband=n;break
        case 'hfov': if(n>=25 && n<=140) prefs.hfov=n;break
        case 'rate': if(speeds.includes(n)) prefs.rate=n;break
        case 'repeat': prefs.repeat=!!value;break
        case 'performance': case 'motion': {
          const id=String(value)
          if(id.startsWith('motion-') || prefs.model==='dance') {busy=true;status()}
          await assets.performance(id)
          await preparePhysics()
          t=0;playing=prefs.motion!==-1
          break
        }
        case 'physics': {
          const mode=modes.find(m=>m===value)
          if(mode && prefs.physics!==mode) {prefs.physics=mode;await preparePhysics()}
          break
        }
        case 'rebake':
          if(prefs.physics!=='off' && value && typeof value==='object') await preparePhysics(settings(value))
          break
        case 'seek': if(n>=0 && n<=stage.duration) {t=n;if(n===stage.duration) playing=false} break
        case 'play': if(stage.duration) {
          if(!playing && t>=stage.duration) t=0
          playing=!playing
        } break
        case 'preset':
          busy=true;status()
          await assets.preset(String(value))
          break
        case 'environment':
          busy=true;status()
          await assets.environment(String(value))
          break
        case 'style': if(value==='pbr'||value==='cel') prefs.profile={...prefs.profile,style:value};break
        case 'reset': await assets.preset('default');break
        default: {
          const control=keys.find(k=>k===key)
          if(control && Number.isInteger(n) && n>=0 && n<=100) prefs.profile[control]=n
        }
      }
      if(key==='style' || keys.some(k=>k===key)) prefs.presetId=undefined
      if(!['seek','play','cancelDrag','recenter'].includes(key)) persist()
    } catch(e) { notice(e) }
    finally {
      busy=false
      if(key==='seek' || key==='play') {
        dirty=true
        progressAt=previewAt=0
        if(key==='play') status()
      } else apply()
      wake()
      flushLibrary()
    }
  }
  function preview(now:number) {
    if(!host.opened || now<previewAt) return
    previewLast=now
    previewAt=now+85
    const eye:Vec3|undefined=physicalEye!==center?[physicalEye[0]/layout.scale,physicalEye[1]/layout.scale,physicalEye[2]/layout.scale]:undefined
    previewFrames.capture(canvas,layout,eye)
  }
  function progress(now:number) {
    if(now-epoch>=1000) {
      fps=Math.round(frames*1000/(now-epoch))
      epoch=now;frames=0
    }
    if(!host.opened || now<progressAt) return
    progressAt=now+240
    send({type:'progress',time:t,playing,fps:suspended?0:fps,camera:tracking.status})
  }
  function actorAnchor(view:Surface) {
    const span=spanning()
    const target=dragging?.id??(span?spanTarget():prefs.target)
    const surface=span ? layout.topology.surfaces.find(s=>s.id===target)
      ??layout.topology.surfaces.find(s=>s.id===layout.anchor.id)! : view
    const point=dragging?.id===surface.id ? dragging.point : prefs.positions[positionKey(span?'span':prefs.layout,surface.id)]
    const flat=dragging?dragging.flat:prefs.spanPoint?.id===surface.id?prefs.spanPoint:undefined
    if(span && flat) return {x:flat.x*layout.scale,y:flat.y*layout.scale}
    return filmPoint(surfacePoint(surface,point),center)
  }
  function draw(now:number) {
    if(parked || physics?.state==='baking' || physics?.state==='checking') return
    const dt=!last || suspended?0:Math.max(0,Math.min(200,now-last))
    last=now
    elapsed+=dt
    if(prefs.scene!==concertId) t+=dt
    else if(playing) {
      t=advance(t,dt,stage.duration,prefs.rate,prefs.repeat)
      if(stage.duration && !prefs.repeat && t>=stage.duration) {
        playing=false
        progressAt=previewAt=0
      }
    }
    if(!suspended) {
      const goal=draft?.gain??prefs.gain
      gain=Math.abs(goal-gain)<.001?goal:gain+(goal-gain)*(1-Math.exp(-dt/110))
      const measured=prefs.view==='fixed'?{yaw:0,pitch:0}:prefs.view==='camera'?tracking.angles(now):
        {yaw:.104*Math.sin(elapsed*.00056),pitch:.028*Math.sin(elapsed*.00081)}
      angles=viewAngles({yaw:measured.yaw*gain,pitch:measured.pitch*gain})
      lastEye=constrain(viewerAt(center,angles))
      // A desktop wall is observed from the current seat. The studio is
      // already rectified to the neutral view and never needs that extra warp.
      physicalEye=!present && spanning() && prefs.view==='camera'?
        constrainSeat(viewerAt(center,measured,tracking.neutralAngles)):center
    }
    world.update(prefs.scene,t)
    const actor=prefs.scene===concertId && !!stage.player
    if(actor) {
      const player=stage.player!
      player.mount.localToWorld(focus.copy(player.focus))
      // A close-up pins the eyes. A full-body shot keeps the body's centre
      // on the same anchor, leaving room for the feet and raised hands.
      const weight=MathUtils.smoothstep(stage.size,1.05,2.4)
      const offset=filmPoint([focus.x,focus.y,focus.z],[0,0,center[2]])
      focusOffset.x=weight*offset.x
      focusOffset.y=weight*offset.y
      rig.orbit(focus,center,angles)
      sharedAnchor=spanning()?actorAnchor(layout.topology.surfaces[0]):undefined
    }
    const count=render(world.scene,output.topology,physicalEye,undefined,undefined,output.bounds)
    if(!count) throw Error('视点在屏幕后方')
    frames++
    dirty=false
    if(present) present(canvas,output)
    else preview(now)
    progress(now)
    if(reportSize) {
      reportSize=false
      send({type:'drawn',size:canvas.width+'x'+canvas.height+' / '+count+' views',
        scene:prefs.scene===concertId?prefs.model:sceneNames[prefs.scene]})
    }
  }
  function idle() {
    return physics?.state==='baking' || physics?.state==='checking' || suspended || (prefs.view==='fixed' && prefs.scene===concertId &&
      (!playing || (!stage.duration && stage.studio)))
  }
  let requested=0,timer=0,stopped=false
  function request() {
    timer=0
    if(!requested && !stopped) requested=requestAnimationFrame(frame)
  }
  function wake() {
    if(!initialized || stopped) return
    if(suspended) {
      if(dirty) draw(performance.now())
      return
    }
    if(animate) return
    if(timer) clearTimeout(timer)
    request()
  }
  function frame(now:number) {
    requested=0
    if(stopped) return
    if((dirty || !idle()) && clock.due(now,dirty)) draw(now)
    if(idle()) {
      last=0
      epoch=now;frames=fps=0
      return
    }
    if(animate) return
    const delay=clock.delay(performance.now(),vsync)
    if(delay>=4) timer=window.setTimeout(request,delay)
    else request()
  }

  // A scan can finish during startup, a file import, or another scan. Compare
  // the oldest unprocessed revision with the latest host snapshot exactly once.
  function flushLibrary() {
    if(!pendingHost || busy || !initialized) return
    if(prefs.scene!==concertId && stage.player) return
    const previous=pendingHost
    pendingHost=undefined
    const different=(id?:string)=>changed(previous,host,id)
    if(!stage.player || ![prefs.model,prefs.performanceId,prefs.environmentId,prefs.presetId].some(different)) return
    void updateLibrary(previous)
  }
  async function updateLibrary(previous:Host) {
    busy=true;status()
    try {
      const affected=changed(previous,host,prefs.model) || changed(previous,host,prefs.performanceId)
      if(await assets.sync(previous)) arrange()
      if(affected) await preparePhysics()
      stage.motion=assets.clipIndex()
      if(stage.duration && t>stage.duration) t=0
      persist()
    } catch(e) {notice(e)}
    finally {
      busy=false;apply();wake();flushLibrary()
    }
  }
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();notice('正在恢复图形设备')})
  canvas.addEventListener('webglcontextrestored',()=>{dirty=reportSize=true;wake()})
  window.addEventListener('pagehide',()=>{
    stopped=true
    clearTimeout(releaseTimer)
    clearTimeout(timer)
    cancelAnimationFrame(requested)
    previewFrames.reset()
    tracking.camera.stop()
  })
  connect(event=>{
    if(event.type==='host') {
      const old=host
      host=event
      if(releasePreview && old?.opened!==host.opened) {
        clearTimeout(releaseTimer)
        if(!host.opened) {
          releaseTimer=window.setTimeout(()=>{
            if(stopped || host.opened || !initialized) return
            parked=true
            buffer=''
            renderer.setDrawingBufferSize(1,1,1)
            releasePreview()
          },30000)
        } else if(parked) {
          parked=false
          arrange()
        }
      }
      const pause=host.paused || host.blocked
      if(pause!==suspended) {
        suspended=pause
        last=0
        dirty=true
        camera()
      }
      if(!old) {
        if(host.baked?.length && native.readModel) offlineBakes(host.baked,native.readModel)
        void init();return
      }
      pendingHost??=old
      if(!initialized) return
      if(JSON.stringify(old.displays)!==JSON.stringify(host.displays)) arrange()
      if(host.opened && (!old.opened || !old.active && host.active)) {dirty=true;previewAt=0;status()}
      if(!host.opened && old.opened) previewFrames.reset()
      flushLibrary()
      if(dirty) wake()
    } else if(event.type==='change') void change(event.key,event.value)
  })
  return (id:string)=>{
    if(focusId===id || !present) return
    focusId=id
    if(!initialized) return
    selectViews()
    dirty=true
    wake()
  }
}
const paper=document.querySelector<HTMLCanvasElement>('#paper')
if(paper) {
  try {startRenderer(paper)} catch(e) {native.send({type:'failure',message:describe(e)})}
}
