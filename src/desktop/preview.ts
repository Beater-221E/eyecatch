import {startRenderer} from './runtime.ts'
import {send as nativeSend,type Event,type Host,type Preferences} from './bridge.ts'
import {selectedDisplay} from './layout.ts'
import {bufferRect} from '../core/render-topology.ts'

// Mirror the existing frames into user-opened windows. No extra WebGL context,
// camera stream or animation clock is needed on the secondary display.
function separateWindows(host:Host,views:CanvasRenderingContext2D[],receive:(event:Event)=>void) {
  const opened=new Map<number,CanvasRenderingContext2D>()
  const button=document.createElement('button')
  button.id='popout'
  button.disabled=true
  button.textContent='独立预览'
  document.querySelector('#center-actor')!.before(button)
  let index=0
  let reschedule=()=>{}
  function animate(frame:FrameRequestCallback) {
    // The dashboard can be hidden behind a full-screen preview. Drive the one
    // shared clock from a visible window, always using dashboard timestamps.
    let driver=window as Window,id=0
    function tick() {
      id=driver.requestAnimationFrame(tick)
      frame(performance.now())
    }
    reschedule=()=>{
      if(!driver.closed) driver.cancelAnimationFrame(id)
      driver=window
      if(document.hidden) for(const ctx of opened.values()) {
        const doc=ctx.canvas.ownerDocument
        if(!doc.hidden && doc.defaultView && !doc.defaultView.closed) {driver=doc.defaultView;break}
      }
      id=driver.requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange',reschedule)
    reschedule()
  }
  function paint(i:number) {
    const ctx=opened.get(i)
    if(!ctx) return
    const output=ctx.canvas,source=views[i].canvas
    if(!output.ownerDocument.defaultView || output.ownerDocument.defaultView.closed) {
      opened.delete(i)
      return
    }
    output.hidden=source.hidden
    if(output.hidden) return
    if(output.width!==source.width || output.height!==source.height) {
      output.width=source.width
      output.height=source.height
    }
    ctx.drawImage(source,0,0)
  }
  button.onclick=()=>{
    const i=index,current=opened.get(i)?.canvas.ownerDocument.defaultView
    if(current && !current.closed) {current.focus();return}
    const display=host.displays[i],ratio=display.w/display.h
    const h=Math.round(Math.min(820,screen.availHeight*.76,screen.availWidth*.76/ratio))
    const win=window.open('','_blank','popup,width='+Math.round(h*ratio)+',height='+h)
    if(!win) return receive({type:'notice',message:'请允许本站打开预览窗口。'})
    win.opener=null
    const doc=win.document
    doc.title='EyeCatch · 屏幕 '+(i+1)+' · 双击切换全屏'
    doc.body.style.cssText='margin:0;background:#05091a;overflow:hidden'
    const output=doc.createElement('canvas')
    output.style.cssText='width:100vw;height:100dvh;object-fit:contain'
    doc.body.append(output)
    output.ondblclick=()=>void (doc.fullscreenElement?doc.exitFullscreen():output.requestFullscreen()).catch(()=>{})
    opened.set(i,output.getContext('2d',{alpha:false})!)
    doc.addEventListener('visibilitychange',reschedule)
    win.addEventListener('pagehide',()=>{opened.delete(i);reschedule()},{once:true})
    paint(i)
  }
  window.addEventListener('pagehide',()=>{
    for(const ctx of opened.values()) ctx.canvas.ownerDocument.defaultView?.close()
    opened.clear()
  })
  return {paint,animate,select(prefs:Preferences,busy:boolean) {
    index=host.displays.indexOf(selectedDisplay(host.displays,prefs.target))
    button.disabled=busy
    button.textContent='弹出屏幕 '+(index+1)
    button.title='在独立窗口查看，可移到另一块显示器，双击全屏'
  }}
}

// Development-only Windows host substitute. Run the same renderer, camera,
// storage and controls with a landscape + portrait pair, without changing Explorer.
export async function preview(receive:(event:Event)=>void) {
  const models=await fetch('/__eyecatch/models.json',{mode:'same-origin'}).then(r=>r.json())
  const host:Host={type:'host',displays:[
    {id:'main',x:0,y:0,w:2880,h:1800,hz:120,primary:true,diagonalMm:356.265},
    {id:'side',x:2880,y:0,w:1600,h:2560,hz:120,primary:false,diagonalMm:405.661}
  ],opened:true,paused:false,blocked:false,active:false,startup:false,
    hbs:!!models.hbs,vrm:!!models.vrm,problem:''}
  document.querySelector('h1')!.textContent='双屏开发预览'
  for(const node of document.querySelectorAll<HTMLElement>('#hide,#desktop-options')) node.hidden=true
  document.getElementById('hint')!.dataset.preview='浏览器仅模拟双屏，不会更改 Windows 桌面。'
  return bindStudio(host,receive).send
}

// Both studio hosts display the original WebGL frames. The Windows editor reads
// real monitor geometry and private models from the native bridge.
export function bindStudio(initial:Host,receive:(event:Event)=>void) {
  let host={...initial},dispatch:(event:Event)=>void
  let views:HTMLCanvasElement[]=[]
  function updateDisplays() {
    receive({...host})
    views=Array.from(document.querySelectorAll<HTMLCanvasElement|HTMLImageElement>('#screens img,#screens canvas'),node=>{
      if(node instanceof HTMLCanvasElement) return node
      const canvas=document.createElement('canvas')
      node.replaceWith(canvas)
      return canvas
    })
  }
  updateDisplays()
  const popouts=host.studio?undefined:separateWindows(host,views.map(c=>c.getContext('2d',{alpha:false})!),receive)
  function sync() {
    updateDisplays()
    dispatch({...host,blocked:host.blocked || !host.opened})
  }
  function release(canvas:HTMLCanvasElement) {
    if(canvas.width!==1) canvas.width=1
    if(canvas.height!==1) canvas.height=1
  }
  const focus=startRenderer(document.createElement('canvas'),{
    releasePreview:host.studio?()=>views.forEach(release):undefined,
    animate:popouts?.animate,
    connect(listener) {dispatch=listener;listener({...host,blocked:host.blocked || !host.opened});return true},
    send(data) {
      const event=data as Event|{type:'drawn'|'arrange'|'output'}|{type:'failure',message:string}
      if(event.type==='status') popouts?.select(event.prefs,event.busy)
      if(host.studio && ['drawn','failure','notice'].includes(event.type)) nativeSend(data)
      switch(event.type) {
        case 'output': if(host.canWallpaper) nativeSend(data);break
        case 'drawn': if(!host.active) {host.active=true;sync()} break
        case 'arrange': break
        case 'failure': host.problem=event.message;receive({...host});break
        default: receive(structuredClone(event))
      }
    },
    present(source,{assigned,bounds}) {
      const sx=source.width/bounds.w,sy=source.height/bounds.h
      host.displays.forEach((screen,i)=>{
        const canvas=views[i]
        canvas.hidden=!assigned.some(other=>other.id===screen.id)
        if(canvas.hidden) {
          if(host.studio) release(canvas)
          return popouts?.paint(i)
        }
        const scale=Math.min(1,1920/screen.w,1920/screen.h,sx,sy)
        const w=Math.round(screen.w*scale),h=Math.round(screen.h*scale)
        if(canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h}
        const ctx=canvas.getContext('2d',{alpha:false})!
        const crop=bufferRect(screen,bounds,source)
        ctx.drawImage(source,crop.x,crop.y,crop.w,crop.h,0,0,w,h)
        popouts?.paint(i)
      })
    }
  })
  return {
    focus,
    update(next:Host) {
      host={...next,paused:host.paused,active:host.active}
      sync()
    },
    send(data:unknown) {
      const event=data as Event|{type:'pause'}
      if(event.type==='pause') {host.paused=!host.paused;sync()}
      else if(event.type==='change') {
        if(host.studio && event.key==='view') nativeSend(event)
        dispatch(event)
      }
    }
  }
}
