import {bufferRect} from '../core/render-topology.ts'
import type {Vec3} from '../core/types.ts'
import type {desktopLayout} from './layout.ts'

function encode(canvas:HTMLCanvasElement) {
  return new Promise<string>((resolve,reject)=>canvas.toBlob(blob=>{
    if(!blob) return reject(Error('预览编码失败'))
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result))
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  },'image/webp',.86))
}

// One in-flight batch plus at most the most recent pending frame. Snapshot
// every crop during the actual WebGL draw, before the back buffer is cleared.
export function thumbnails(send:(event:unknown)=>void) {
  const buffers=new Map<string,CanvasRenderingContext2D>()
  let busy=false,pending:(()=>void)|undefined,version=0
  function reset() {
    version++
    pending=undefined
    buffers.clear()
  }
  function capture(canvas:HTMLCanvasElement,layout:ReturnType<typeof desktopLayout>,eye?:Vec3) {
    const current=version
    for(const s of layout.assigned) {
      let ctx=buffers.get(s.id)
      if(!ctx) {
        ctx=document.createElement('canvas').getContext('2d',{alpha:false})!
        buffers.set(s.id,ctx)
      }
      const crop=bufferRect(s,layout.bounds,canvas)
      const ratio=Math.min(540/s.w,440/s.h)
      const w=Math.round(s.w*ratio),h=Math.round(s.h*ratio)
      if(ctx.canvas.width!==w || ctx.canvas.height!==h) {ctx.canvas.width=w;ctx.canvas.height=h}
      ctx.drawImage(canvas,crop.x,crop.y,crop.w,crop.h,0,0,w,h)
    }
    async function flush() {
      busy=true
      pending=undefined
      try {
        const pairs=await Promise.all(layout.assigned.map(async s=>[s.id,await encode(buffers.get(s.id)!.canvas)]))
        if(current===version) send({type:'preview',images:Object.fromEntries(pairs),eye})
      } catch { /* A later frame retries after context loss. */ }
      finally {busy=false;next()}
    }
    if(busy) pending=flush
    else void flush()
  }
  function next() {pending?.()}
  return {capture,reset}
}
