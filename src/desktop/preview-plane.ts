import {Matrix3, Vector3} from 'three'
import type {Quad,Vec3} from '../core/types.ts'
import {boundedPosition} from '../scene/position.ts'

type Point={x:number,y:number}
const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,x))

function bounds(points:Point[]) {
  const x=points.map(p=>p.x),y=points.map(p=>p.y)
  return {left:Math.min(...x),right:Math.max(...x),top:Math.min(...y),bottom:Math.max(...y)}
}

// An oblique panel projects to a general quadrilateral. Clamping local UVs
// would pick the wrong edge, and the inverse may be singular outside the face.
function closest(view:{local:(x:number,y:number)=>Point},edges:Point[],x:number,y:number) {
  const uv=view.local(x,y)
  const inside=(n:number)=>n>=-1e-8 && n<=1+1e-8
  if(inside(uv.x) && inside(uv.y)) return {uv,distance:0}
  let best={uv,distance:Infinity}
  for(let i=0;i<4;i++) {
    const a=edges[i],b=edges[(i+1)%4],dx=b.x-a.x,dy=b.y-a.y
    const t=clamp(((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy),0,1)
    const qx=a.x+dx*t,qy=a.y+dy*t,distance=Math.hypot(qx-x,qy-y)
    if(distance<best.distance) best={uv:view.local(qx,qy),distance}
  }
  return best
}

// Reassemble raw wall buffers as seen from the calibrated seat. For each
// monitor H maps local (u,v,1) onto the same projection of its physical plane.
// The inverse is also the hit test for dragging across a tilted edge.
export function previewPlane(panels:readonly {corners:Quad}[],seat:Vec3,width:number,height:number,focus?:number,live?:Vec3) {
  const projector=([cx,cy,d]:Vec3)=>([x,y,z]:Vec3)=>new Vector3(x-cx*z/d,-y+cy*z/d,1-z/d)
  const project=projector(seat)
  const projected=panels.map(s=>s.corners.map(project).map(p=>p.divideScalar(p.z)))
  // Focusing changes only the frame, never the available movement in mm.
  const all=bounds(projected.flat())
  const frame=focus!==undefined && projected[focus]?bounds(projected[focus]):all
  const {left,top}=frame,w=frame.right-left,h=frame.bottom-top
  const k=Math.max(.001,Math.min(width/w,height/h))
  const views=panels.map(({corners:[bl,,tl,tr]})=>{
    function matrixFor(ray:typeof project) {
      const origin=ray(tl),across=ray(tr).sub(origin),down=ray(bl).sub(origin)
      return new Matrix3().set(k,0,-k*left,0,k,-k*top,0,0,1)
        .multiply(new Matrix3().set(across.x,down.x,origin.x,across.y,down.y,origin.y,across.z,down.z,origin.z))
    }
    const m=matrixFor(project)
    const inverse=m.clone().invert()
    // Undo the actual wall's warp from the very same frame. Keep the frame
    // and the drag coordinates stable even when the viewer moves.
    const [a,b,c,e,f,g,l,n,p]=(live?matrixFor(projector(live)):m).elements
    const W=Math.max(1,Math.round(k*new Vector3(...tl).distanceTo(new Vector3(...tr))))
    const H=Math.max(1,Math.round(k*new Vector3(...tl).distanceTo(new Vector3(...bl))))
    const matrix=[a/W,b/W,0,c/W,e/H,f/H,0,g/H,0,0,1,0,l,n,0,p]
    function transform(matrix:Matrix3,x:number,y:number) {
      const q=new Vector3(x,y,1).applyMatrix3(matrix)
      return {x:q.x/q.z,y:q.y/q.z}
    }
    return {
      style:{left:'0',top:'0',width:W+'px',height:H+'px',transform:'matrix3d('+matrix.join(',')+')'},
      point:(u:number,v:number)=>transform(m,u,v),
      local:(x:number,y:number)=>transform(inverse,x,y)
    }
  })
  // The neutral ray intersects z=0 at (x,y) in mm, +Y upwards. A single
  // continuous position survives gaps, overlapping faces and zoom changes.
  const pixel=({x,y}:Point)=>({x:(x-left)*k,y:(-y-top)*k})
  const edges=projected.map(([bl,br,tl,tr])=>[bl,br,tr,tl].map(p=>pixel({x:p.x,y:-p.y})))
  function drag(x:number,y:number,previous:number) {
    const flat={x:clamp(left+x/k,all.left,all.right),y:-clamp(top+y/k,all.top,all.bottom)}
    const pos=pixel(flat)
    // Keep a local percentage for legacy controls. Where two panels overlap,
    // an exact tie belongs to the last panel, independent of inverse roundoff.
    const hit=(i:number)=>closest(views[i],edges[i],pos.x,pos.y)
    let index=views[previous]?previous:0,best=hit(index)
    for(let i=0;i<views.length && best.distance>0;i++) {
      if(i===index) continue
      const candidate=hit(i)
      if(candidate.distance<best.distance-1e-8) {index=i;best=candidate}
    }
    const {uv}=best
    return {index,flat,point:boundedPosition((uv.x-.5)*100,(.5-uv.y)*100)}
  }
  function home(primary=0) {
    // Only a reset snaps to the nearest visible point. A drag remains
    // continuous over a bezel or an empty gap between tilted panels.
    const p=pixel({x:seat[0],y:seat[1]})
    let index=views[primary]?primary:0
    let best=closest(views[index],edges[index],p.x,p.y)
    for(let i=0;i<views.length && best.distance>0;i++) {
      const candidate=closest(views[i],edges[i],p.x,p.y)
      if(candidate.distance<best.distance-1e-8) {index=i;best=candidate}
    }
    const {uv}=best
    const at=views[index].point(uv.x,uv.y)
    return {index,point:boundedPosition((uv.x-.5)*100,(.5-uv.y)*100),
      flat:{x:left+at.x/k,y:-top-at.y/k}}
  }
  return {width:k*w,height:k*h,views,pixel,drag,home}
}
