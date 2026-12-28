import { DataTexture, LinearFilter, RedFormat, type BufferGeometry } from 'three'

// An orthographic light-space depth texture of the actual fringe. A static
// pose lets us rasterize once at load time instead of once per panel/frame.
// Keep this projection in sync with fringe() in the character shader.
export function fringeDepth(locks: BufferGeometry[]) {
  const side=512
  const depth=new Uint8Array(side*side)
  for (const geometry of locks) {
    const source=geometry.getAttribute('position')
    const index=geometry.index!.array
    const p=new Float32Array(source.count*3)
    for (const id of index) {
      const z=source.getZ(id)
      p[id*3]=(source.getX(id)+.26*(z-.095)+.12)*side/.24-.5
      p[id*3+1]=(source.getY(id)-.52*(z-.095)-1.35)*side/.24-.5
      p[id*3+2]=z*1500
    }
    for (let i=0;i<index.length;i+=3) {
      const a=index[i]*3,b=index[i+1]*3,c=index[i+2]*3
      const x=p[a],y=p[a+1],z=p[a+2]
      const u=p[b]-x,v=p[b+1]-y,s=p[c]-x,t=p[c+1]-y
      const area=u*t-v*s
      if (Math.abs(area)<1e-6) continue
      const xmin=Math.max(0,Math.ceil(x+Math.min(0,u,s)))
      const xmax=Math.min(side-1,Math.floor(x+Math.max(0,u,s)))
      const ymin=Math.max(0,Math.ceil(y+Math.min(0,v,t)))
      const ymax=Math.min(side-1,Math.floor(y+Math.max(0,v,t)))
      for(let py=ymin;py<=ymax;py++) for(let px=xmin;px<=xmax;px++) {
        const m=((px-x)*t-(py-y)*s)/area,n=((py-y)*u-(px-x)*v)/area
        if (m<0 || n<0 || m+n>1) continue
        const k=py*side+px
        depth[k]=Math.max(depth[k],Math.round(z+m*(p[b+2]-z)+n*(p[c+2]-z)))
      }
    }
  }
  const texture=new DataTexture(depth,side,side,RedFormat)
  texture.magFilter=texture.minFilter=LinearFilter
  texture.needsUpdate=true
  return texture
}
