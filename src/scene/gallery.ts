import { CanvasTexture, Group, MathUtils, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, ShaderMaterial, SRGBColorSpace, Vector3 } from 'three'
import type { LocalModel } from './local-model.ts'
import { random } from './space.ts'

type Brush = CanvasRenderingContext2D
function gradient(ctx: Brush, y0:number,y1:number, colours: string[]) {
  const g=ctx.createLinearGradient(0,y0,0,y1)
  colours.forEach((c,i)=>g.addColorStop(i/(colours.length-1),c))
  return g
}

function glow(ctx: Brush,x:number,y:number,r:number,colour:string) {
  const g=ctx.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,colour)
  g.addColorStop(1,colour.slice(0,7)+'00')
  ctx.fillStyle=g
  ctx.fillRect(x-r,y-r,2*r,2*r)
}

// Draw each plane in stage units, then soften it just once. Separate physical
// depths allow the viewer to look past the window frame into the sky.
function layer(z:number,blur:number,draw:(ctx:Brush)=>void) {
  const source=document.createElement('canvas')
  source.width=1600
  source.height=800
  const ctx=source.getContext('2d')!
  ctx.translate(800,400)
  draw(ctx)
  const dst=document.createElement('canvas')
  dst.width=source.width
  dst.height=source.height
  const target=dst.getContext('2d')!
  target.filter='blur('+blur+'px)'
  target.drawImage(source,0,0)
  const map=new CanvasTexture(dst)
  map.colorSpace=SRGBColorSpace
  const plane=new Mesh(new PlaneGeometry(1600,800),new MeshBasicMaterial({
    map,transparent:true,depthWrite:false
  }))
  plane.position.z=z
  plane.renderOrder=z
  return plane
}

function sky(ctx:Brush) {
  const rand=random(927)
  ctx.fillStyle=gradient(ctx,-290,165,['#48587b','#728fbe','#b8cde0','#f7d8d8','#a59fc7'])
  ctx.fillRect(-800,-400,1600,800)
  glow(ctx,-214,-130,320,'#fff0cace')
  // High clouds above a distant waterfront.
  for(let j=0;j<28;j++) {
    const x=rand()*1460-730, y=rand()*238-191
    for(let i=0;i<18;i++){
      ctx.fillStyle='rgba(255,253,250,'+(.06+rand()*.22)+')'
      ctx.beginPath()
      ctx.ellipse(x+rand()*123,y-rand()*19,9+rand()*67,3+rand()*23,0,0,Math.PI*2)
      ctx.fill()
    }
  }
  for(let k=0;k<2;k++) {
    for(let x=-800;x<800;){
      const h=rand()*49+8+36*(1-k),w=rand()*20+7
      ctx.fillStyle=rand()>.5 ? ['#adaecb71','#848bae99'][k] : ['#e2cddbaf','#b6b3cbbf'][k]
      ctx.fillRect(x,115-h,w,h)
      ctx.fillStyle='#fff5e7aa'
      ctx.fillRect(x,115-h,w*.22,h)
      if(rand()>.8) ctx.fillRect(x+w/2,98-h,2,19)
      x+=w-.5
    }
  }
  ctx.fillStyle=gradient(ctx,114,390,['#98b3d2','#eacfd3','#cbc2d1'])
  ctx.fillRect(-800,114,1600,295)
  for(let i=0;i<340;i++) {
    ctx.fillStyle='#fff8f2bc'
    ctx.fillRect(rand()*1480-740,118+rand()*101,rand()*43,rand()*3)
  }
}

function windows(ctx:Brush) {
  const rand=random(15)
  for(let bay=-3;bay<=3;bay++) {
    const x=bay*254
    for(const [r,w,c] of [[126,13,'#807d99'],[125,9,'#e3c7ad'],[124,6,'#fffae7'],[114,2,'#f5d6aa'],[111,1,'#fffef6']] as const){
      ctx.beginPath()
      ctx.moveTo(x-r,161)
      ctx.arc(x,-59,r,Math.PI,Math.PI*2)
      ctx.lineTo(x+r,161)
      ctx.strokeStyle=c
      ctx.lineWidth=w
      ctx.stroke()
    }
    for(const dx of [-89,89]) {
      ctx.fillStyle='#fffae8bd'
      ctx.fillRect(x+dx,-131,2,245)
      ctx.beginPath()
      ctx.arc(x+dx,-59,12,0,Math.PI*2)
      ctx.strokeStyle='#fff1d3cd'
      ctx.lineWidth=1.8
      ctx.stroke()
    }
    const col=x+127
    for(const [y,w,h,c] of [[-58,22,210,'#958ca6'],[-58,18,210,'#d2c5c9'],[-58,8,210,'#fff2d8'],
        [-62,30,7,'#fcf7e9'],[-54,25,4,'#bf9e85'],[69,26,14,'#f9e8d5'],[65,28,5,'#d6ae88']] as const) {
      ctx.fillStyle=c
      ctx.fillRect(col-w/2,y,w,h)
    }
    for(const y of [-59,42,82,115]) {
      ctx.fillStyle=y<80 ? '#fff8ee6a' : '#aba3b4'
      ctx.fillRect(x-126,y,252,y<80 ? 2 : 8)
      ctx.fillStyle='#fff4db'
      ctx.fillRect(x-126,y-2,252,3)
    }
  }
  // Wide shafts of window light.
  for(const x of [-330,-154,105,330]) {
    const g=ctx.createLinearGradient(x,0,x+105,-58)
    g.addColorStop(0,'#fffffa00')
    g.addColorStop(.38,'#fffce775')
    g.addColorStop(.85,'#fffaff15')
    g.addColorStop(1,'#fffaff00')
    ctx.fillStyle=g
    ctx.fillRect(-780,-390,1560,780)
  }
  for(let i=0;i<240;i++) {
    const x=rand()*1050-525,y=rand()*400-220,r=1+rand()**3*6
    ctx.fillStyle=rand()>.66 ? '#ffe8c5c4' : '#ffffffcf'
    ctx.beginPath()
    ctx.arc(x,y,r,0,2*Math.PI)
    ctx.fill()
  }
  glow(ctx,-166,-107,156,'#fff3dfe8')
  glow(ctx,174,73,112,'#ffdbf090')
}

function flowers(ctx:Brush) {
  const rand=random(23)
  for(const sign of [-1,1]) {
    for(let i=0;i<860;i++) {
      const x=sign*(76+rand()*303)
      const height = 75+16*Math.cos(.057*x)-.20*(Math.abs(x)-115)
      const y=height+rand()*(132-height)
      ctx.fillStyle=rand()>.6 ? '#416b84be' : '#639895c5'
      ctx.beginPath()
      ctx.ellipse(x,y+4,2+rand()*3,4+rand()*9,rand()*3,0,Math.PI*2)
      ctx.fill()
      if(i%3 || y>93) continue
      ctx.fillStyle=['#f7bfd9','#fff1e6','#e898b3','#fffdf7'][i%4]
      const r=1+rand()*3
      for(let k=0;k<5;k++){
        const a=k*1.257
        ctx.beginPath()
        ctx.arc(x+Math.cos(a)*r,y+Math.sin(a)*r,r,0,Math.PI*2)
        ctx.fill()
      }
      glow(ctx,x,y,r,'#f7b561')
    }
  }
}

export function createGallery() {
  const group=new Group()
  group.add(layer(-370,2.8,sky),layer(-175,1.6,windows),layer(-215,2.1,flowers))
  return group
}

export function createFloor() {
  const left=new Vector3(9,-4,1),right=new Vector3(-9,-4,1),toe=new Vector3()
  const inverse=new Matrix4()
  const floor=new Mesh(new PlaneGeometry(1250,860),new ShaderMaterial({
    uniforms:{leftFoot:{value:left},rightFoot:{value:right},solid:{value:true}},
    vertexShader:`
      varying vec2 p;
      void main(){
        p=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 p;
      uniform vec3 leftFoot, rightFoot;
      uniform bool solid;
      float contact(vec3 foot){
        vec2 delta=(p-foot.xy)/vec2(7.2,16.);
        return foot.z*exp(-dot(delta,delta));
      }
      void main(){
        float feet=max(contact(leftFoot),contact(rightFoot));
        vec2 shadow=(p-vec2(13.,13.))/vec2(51.,29.);
        float shade=exp(-dot(shadow,shadow));
        if(!solid){
          gl_FragColor=vec4(.04,.035,.06,.4*feet+.2*shade);
          return;
        }
        float r=length(p);
        vec3 c=mix(vec3(1.,.966,.937),vec3(.655,.69,.829),smoothstep(0.,243.,r));
        c+=vec3(.10,.095,.075)*smoothstep(.18,.28,cos(p.x*.043-p.y*.014));
        c-=vec3(.08,.093,.058)*exp(-abs(r-95.)*.7);
        c-=vec3(.18,.19,.122)*exp(-abs(r-101.)*.52);
        c-=vec3(.42,.41,.31)*feet;
        c-=vec3(.23,.24,.16)*shade;
        gl_FragColor=vec4(c,1.);
      }`
  }))
  floor.rotation.x=-Math.PI/2
  floor.position.y=-104.1
  function solid(value:boolean) {
    floor.material.uniforms.solid.value=value
    floor.material.depthWrite=value
    floor.material.transparent=!value
    floor.renderOrder=value?0:-6
  }
  function placeFeet(feet?:LocalModel['feet']) {
    if(!feet) {
      left.set(9,-4,1)
      right.set(-9,-4,1)
      return
    }
    // Floor-local XY follows the soles through turns and zoom. Local Z is
    // height above the plane, in the same model-normalised units as restHeight.
    floor.updateWorldMatrix(true,false)
    inverse.copy(floor.matrixWorld).invert()
    for(let i=0;i<2;i++) {
      const foot=feet[i],point=i===0?left:right
      foot.ankle.getWorldPosition(point).applyMatrix4(inverse)
      const lift=point.z-foot.restHeight
      if(foot.toe) point.lerp(foot.toe.getWorldPosition(toe).applyMatrix4(inverse),.35)
      point.z=1-MathUtils.smoothstep(lift,1,18)
    }
  }
  return {mesh:floor,solid,placeFeet}
}
