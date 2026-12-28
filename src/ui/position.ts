import { boundedPosition, centered, isPosition, type Position } from '../scene/position.ts'
import { button, el, input, range, storageGet, storageSet } from './dom.ts'

export function positionControls(stage:{position:Position},editable:()=>boolean) {
  const view=el('view'),key='artist.position'
  try {
    const saved=JSON.parse(storageGet(key)??'null')
    if(isPosition(saved)) stage.position=saved
  } catch { /* Keep the centre if a saved position cannot be read. */ }
  function display() {
    range('artist-x',stage.position.x)
    range('artist-y',stage.position.y)
  }
  function move(point:Position,save=true) {
    stage.position=point
    display()
    if(save) storageSet(key,JSON.stringify(point))
  }
  for(const axis of ['x','y'] as const) {
    const slider=input('artist-'+axis)
    slider.oninput=()=>move({...stage.position,[axis]:slider.valueAsNumber})
  }
  const reset=()=>move({...centered})
  button('center-artist').onclick=reset
  let drag:{pointer:number,start:Position,x:number,y:number}|undefined
  // Capture the gesture before PointerEye consumes it. A drag edits the model
  // without also moving the viewer. Touch users can use the two sliders.
  view.addEventListener('pointerdown',e=>{
    if(!editable() || !e.shiftKey || e.button!==0 || !e.isPrimary) return
    e.stopImmediatePropagation()
    view.setPointerCapture(e.pointerId)
    view.classList.add('moving')
    drag={pointer:e.pointerId,start:stage.position,x:e.clientX,y:e.clientY}
  },true)
  view.addEventListener('pointermove',e=>{
    if(!drag || drag.pointer!==e.pointerId) return
    e.stopImmediatePropagation()
    if(!editable()) return
    move(boundedPosition(drag.start.x+(e.clientX-drag.x)*100/view.clientWidth,
      drag.start.y-(e.clientY-drag.y)*100/view.clientHeight),false)
  },true)
  view.addEventListener('lostpointercapture',e=>{
    if(drag?.pointer!==e.pointerId) return
    if(editable()) move(stage.position)
    view.classList.remove('moving')
    drag=undefined
  })
  return {reset,refresh(visible:boolean) {
    el('artist-placement').hidden=!visible
    display()
    button('center-artist').disabled=input('artist-x').disabled=input('artist-y').disabled=!editable()
  }}
}
