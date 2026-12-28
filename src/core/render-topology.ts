import { PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import { preparePlane, setOffAxisProjection } from './offAxis.ts'
import type { Surface, Topology, Vec3, Viewport } from './types.ts'

/** Top-left desktop coordinates to top-left drawing-buffer pixels. The buffer
 * size is floored by Three.js, so use its actual dimensions for both edges. */
export function bufferRect(rect:Viewport,bounds:Viewport,canvas:{width:number,height:number}):Viewport {
  const left=rect.x-bounds.x, top=rect.y-bounds.y
  const x=Math.round(left*canvas.width/bounds.w), y=Math.round(top*canvas.height/bounds.h)
  return {x,y,w:Math.round((left+rect.w)*canvas.width/bounds.w)-x,
    h:Math.round((top+rect.h)*canvas.height/bounds.h)-y}
}

function desktopViewport(v:Viewport,bounds:Viewport,renderer:WebGLRenderer):Viewport {
  // Flip before rounding: rounding the bottom edge first can disagree with
  // the preview's top edge by one pixel when a boundary falls on a half-pixel.
  const canvas=renderer.domElement, ratio=renderer.getPixelRatio()
  const r=bufferRect({x:bounds.x+v.x,y:bounds.y+bounds.h-v.y-v.h,w:v.w,h:v.h},bounds,canvas)
  // setViewport and setScissor both multiply each argument by the pixel ratio.
  return {x:r.x/ratio,y:(canvas.height-r.y-r.h)/ratio,w:r.w/ratio,h:r.h/ratio}
}

export function createViewportRenderer(renderer: WebGLRenderer,
  drawView?: (scene:Scene,camera:PerspectiveCamera,surface:Surface)=>void) {
  const camera = new PerspectiveCamera()
  let last: Topology | undefined
  let windowId: string | undefined
  function prepare(t:Topology,owner?:string) {
    const panels=t.surfaces.filter(s=>!s.owner || s.owner===owner)
    return panels.map((surface,i)=>{
      const a=surface.viewport
      const overlaps=panels.some(({viewport:b},j)=>j<i &&
        a.x<b.x+b.w && b.x<a.x+a.w && a.y<b.y+b.h && b.y<a.y+a.h)
      return {surface,plane:preparePlane(surface.corners),overlaps}
    })
  }
  let views: ReturnType<typeof prepare> = []
  renderer.autoClear = false

  return function renderTopology(scene: Scene, topology: Topology, eye: Vec3, owner?: string,
    beforeView?: (surface:Surface)=>void, bounds?:Viewport) {
    if (last !== topology || windowId !== owner) {
      views = prepare(topology, owner)
      last = topology
      windowId = owner
    }
    renderer.setScissorTest(false)
    renderer.clear()
    renderer.setScissorTest(true)
    let drawn = 0
    for (const { surface, plane, overlaps } of views) {
      const { x, y, w, h } = bounds ? desktopViewport(surface.viewport,bounds,renderer) : surface.viewport
      if (w <= 0 || h <= 0 || !setOffAxisProjection(camera, surface.corners, eye, 2, 5000, plane)) continue
      renderer.setViewport(x, y, w, h)
      renderer.setScissor(x, y, w, h)
      // The full frame was just cleared. Desktop panels share rounded edges,
      // so only overlapping panels can inherit a previous panel's depth.
      if (!bounds || overlaps) renderer.clearDepth()
      beforeView?.(surface)
      if (drawView) drawView(scene,camera,surface)
      else renderer.render(scene, camera)
      drawn++
    }
    renderer.setScissorTest(false)
    return drawn
  }
}
