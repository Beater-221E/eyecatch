// The subject never deforms. Project the posed triangles along a sphere of
// directions once, so the browser only has to interpolate two visibility terms.
// Model space is in metres. No per-frame shadow targets or viewport UVs.
import { Vector3 } from 'three'

export function bakeLight(position, normal, faces) {
  const count = position.length/3
  const xyz = new Float32Array(position.length)
  const triangles = new Uint32Array(faces.length*3)
  for (let i=0;i<faces.length;i++) triangles.set(faces[i].indices,3*i)
  const side = 1024, pixels = (side-4)/2.02
  const depth = new Float32Array(side*side)
  const sky = new Float32Array(count), weight = new Float32Array(count)
  const key = new Float32Array(count), total = new Float32Array(count)

  function project(light, isKey) {
    const u = new Vector3(light.z,0,-light.x).normalize()
    const v = new Vector3().crossVectors(light,u)
    depth.fill(-10)
    for (let i=0;i<position.length;i+=3) {
      const x = position[i], y = position[i+1]-.80, z = position[i+2]+.12
      xyz[i] = side*.5 + pixels * (x*u.x + z*u.z)
      xyz[i+1] = side*.5 + pixels * (x*v.x + y*v.y + z*v.z)
      xyz[i+2] = x*light.x + y*light.y + z*light.z
    }
    // Orthographic depth, including back faces so thin clothing casts shadows.
    for (let f=0;f<triangles.length;f+=3) {
      const a=triangles[f]*3,b=triangles[f+1]*3,c=triangles[f+2]*3
      const ax=xyz[a],ay=xyz[a+1],az=xyz[a+2]
      const bx=xyz[b],by=xyz[b+1],bz=xyz[b+2]
      const cx=xyz[c],cy=xyz[c+1],cz=xyz[c+2]
      const x0=Math.ceil(Math.min(ax,bx,cx)),x1=Math.floor(Math.max(ax,bx,cx))
      const y0=Math.ceil(Math.min(ay,by,cy)),y1=Math.floor(Math.max(ay,by,cy))
      if (x0>x1 || y0>y1) continue
      const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax)
      if (Math.abs(det)<1e-6) continue
      const dx1=(cy-ay)/det,dy1=(ax-cx)/det,dx2=(ay-by)/det,dy2=(bx-ax)/det
      for (let y=y0;y<=y1;y++) {
        let p=(x0-ax)*dx1+(y-ay)*dy1,q=(x0-ax)*dx2+(y-ay)*dy2
        for (let x=x0;x<=x1;x++,p+=dx1,q+=dx2) {
          if (p<0 || q<0 || p+q>1) continue
          const at=y*side+x, z=az+(bz-az)*p+(cz-az)*q
          if (depth[at]<z) depth[at]=z
        }
      }
    }
    for (let j=0,i=0;j<count;j++,i+=3) {
      const cosine = normal[i]*light.x+normal[i+1]*light.y+normal[i+2]*light.z
      if (cosine<=0) continue
      const z = depth[Math.round(xyz[i+1])*side+Math.round(xyz[i])]
      const gap = z-xyz[i+2]-.0014-.0011/Math.max(.12,cosine)
      const lit = 1-Math.min(1,Math.max(0,gap/.002))
      if (isKey) {
        key[j] += cosine*lit
        total[j] += cosine
      } else {
        // Keep distant occlusion soft, e.g. ponytails well behind the body.
        const w = cosine*(1+light.y*.42)
        sky[j] += w*(lit + (1-lit)*Math.min(.72,Math.max(0,gap-.025)*2.7))
        weight[j] += w
      }
    }
  }
  const samples=80, softbox=24
  for (let k=0;k<samples;k++) {
    const h=(k+.5)*2/samples-1,r=Math.sqrt(1-h*h),a=k*2.399963
    project(new Vector3(Math.cos(a)*r,h,Math.sin(a)*r),false)
  }
  for (let k=0;k<softbox;k++) {
    const a=k*2.399963, r=Math.sqrt((k+.5)/softbox)*.37
    project(new Vector3(-.38+r*Math.cos(a),.69+r*Math.sin(a),.74).normalize(),true)
  }
  const light = new Uint16Array(count*2)
  for (let i=0;i<count;i++) {
    light[2*i] = Math.round(65535*(weight[i]>0 ? sky[i]/weight[i] : 1))
    light[2*i+1] = Math.round(65535*(total[i]>.1 ? key[i]/total[i] : 1))
  }
  return light
}
