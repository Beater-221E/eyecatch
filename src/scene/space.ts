import {
  AdditiveBlending, BackSide, BufferGeometry, CanvasTexture, DoubleSide, Float32BufferAttribute,
  Group, Mesh, MeshBasicMaterial, MirroredRepeatWrapping, Points, PointsMaterial, RingGeometry,
  ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector3
} from 'three'

export function random(seed: number) {
  return () => { seed = (1664525*seed + 1013904223) >>> 0; return seed/4294967296 }
}

function texture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return map
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string) {
  const gradient = ctx.createRadialGradient(x,y,0,x,y,radius)
  gradient.addColorStop(0,color)
  gradient.addColorStop(.28,color+'60')
  gradient.addColorStop(1,color+'00')
  ctx.fillStyle = gradient
  ctx.fillRect(x-radius,y-radius,2*radius,2*radius)
}

/** A world-space sky enclosing all viewing directions, including downward rays. */
export function starfield() {
  const rand = random(701)
  const w = 2048, h = 1280
  const map = texture(w,h,ctx => {
    const cloud = texture(w/2,h/2,noise => {
      const data = noise.createImageData(w/2,h/2)
      const field = Float32Array.from({length:65536},()=>rand())
      function sample(x: number,y: number) {
        const i = Math.floor(x), j = Math.floor(y)
        const read = (x: number,y: number) => field[(x & 255) + ((y & 255)<<8)]
        const u = x-i, v = y-j, a = u*u*(3-2*u), b = v*v*(3-2*v)
        return (read(i,j)*(1-a)+read(i+1,j)*a)*(1-b)+(read(i,j+1)*(1-a)+read(i+1,j+1)*a)*b
      }
      for(let j=0; j<h/2; j++) for(let i=0;i<w/2;i++) {
        const x = (i-w/4)/200, y = (j-h/4)/200
        let f = 0, amp = .52, k = 4
        for(let o=0;o<7;o++) {
          f += (sample(x*k+22, y*k+21)-.5)*amp
          k *= 2.1
          amp *= .61
        }
        const strip = y+x*.42+.06+f*.68
        const blue = Math.exp(-3*strip*strip-.48*x*x)*Math.pow(Math.max(.01,.5+f),2)
        const haze = Math.exp(-1.8*(y+.3)**2-1.4*(x+.37)**2)
        const violet = Math.exp(-8*(y-.1+x*.78)**2 - 3*(x-.7)**2)*(.52+f)
        const index = (i+j*w/2)*4
        data.data[index] = 4 + 20*blue + 38*violet + 3*haze
        data.data[index+1] = 8 + 53*blue + 27*violet + 11*haze
        data.data[index+2] = 22 + 107*blue + 67*violet + 34*haze
        data.data[index+3] = 255
      }
      noise.putImageData(data,0,0)
    })
    ctx.drawImage(cloud.image,0,0,w,h)
    cloud.dispose()
    ctx.globalCompositeOperation = 'lighter'
    for (let i=0; i<14300; i++) {
      const x = rand()*w, y = rand()*h, r = rand()**6
      const color = rand() > .83 ? '#ffcca1' : rand()>.6 ? '#80aaff' : '#cfdeff'
      ctx.globalAlpha = .18+rand()*.72
      if (r>.96) {
        glow(ctx,x,y,r*5,color)
        if (rand()>.94) {
          glow(ctx,x,y,19,'#588bff')
          ctx.fillStyle = color
          ctx.fillRect(x-.32,y-7,.64,14)
          ctx.fillRect(x-7,y-.32,14,.64)
        }
      }
      ctx.fillStyle = color
      ctx.fillRect(x,y,.44+r,.44+r)
    }
  })
  map.wrapS = map.wrapT = MirroredRepeatWrapping
  map.repeat.set(-2.12,1.7)
  map.offset.set(1.56,-.35)
  const sky = new Mesh(new SphereGeometry(2150,96,64,-Math.PI*1.5),
    new MeshBasicMaterial({ map, side:BackSide, depthWrite:false }))
  sky.renderOrder = -10
  return sky
}

export function halo(color: string, diameter: number, opacity: number) {
  const map = texture(128,128,ctx=>glow(ctx,64,64,64,'#ffffff'))
  const sprite = new Sprite(new SpriteMaterial({ map,color,opacity,transparent:true,
    blending:AdditiveBlending,depthWrite:false }))
  sprite.scale.setScalar(diameter)
  return sprite
}

const vertex = `
  varying vec3 pos;
  varying vec3 world;
  void main(){
    pos = position;
    world = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
  }`
const noise = `
  float hash(vec3 p) {
    p = fract(p*.1031);
    p += dot(p, p.yzx+33.33);
    return fract((p.x+p.y)*p.z);
  }
  float noise(vec3 p) {
    vec3 i=floor(p), u=fract(p);
    u=u*u*(3.-2.*u);
    return mix(
      mix(mix(hash(i),hash(i+vec3(1,0,0)),u.x),
          mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),u.x),u.y),
      mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),u.x),
          mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),u.x),u.y),u.z);
  }
  float fbm(vec3 p) {
    return .53*noise(p)+.27*noise(p*2.13)+.14*noise(p*4.36)+.06*noise(p*8.87);
  }
`
const light = 'const vec3 sun = vec3(-.619,.664,.418);'
const common = `
  varying vec3 pos;
  varying vec3 world;
  uniform float time;
  uniform vec3 origin;
  ${noise}
  ${light}
`

const atmosphere = `
  ${common}
  void main(){
    vec3 n = normalize(pos);
    vec3 view = normalize(cameraPosition-world);
    float mu = max(.0, dot(view,normalize(world-origin)));
    float l = dot(n,sun);
    float twist = time*.035;
    vec3 p = vec3(mat2(cos(twist),-sin(twist),sin(twist),cos(twist))*n.xz,n.y);
    float band = n.y + .038*(fbm(p*6.)-.5) + .011*(fbm(p*31.)-.5);
    float clouds = fbm(p*vec3(8.,8.,22.)+band*vec3(.0,.0,92.));
    float wide = smoothstep(.22,.78, noise(vec3(band*11.+4.1,2.,1.)));
    float ripples = .5+.5*sin(band*192.+clouds*4.);
    float thin = mix(noise(vec3(band*415.,1.,4.)),.5,smoothstep(.001,.005,fwidth(band)));
    float shade = wide*.53 + .29*clouds + .1*ripples + .08*thin;
    vec3 albedo = mix(vec3(.62,.26,.16),vec3(1.09,.83,.55),shade);
    albedo += vec3(.03,.13,.18)*smoothstep(.45,.73,shade);
    albedo += vec3(.065,.095,.115)*(1.-smoothstep(.02,.20,abs(band-.08)));
    albedo *= 1.+(thin-.5)*.12;
    float dist = -n.y/sun.y;
    float r = length(n+dist*sun);
    float shadow = smoothstep(1.24,1.32,r)*(1.-smoothstep(2.07,2.31,r))*step(.0,dist);
    shadow *= 1.-.5*exp(-pow(abs(r-1.78)*38.,2.));
    vec3 dusk = vec3(.044,.049,.116) + albedo*vec3(.105,.099,.21);
    vec3 col = mix(dusk,albedo*(.46+.68*sqrt(max(l,.0))),smoothstep(-.16,.38,l));
    col *= 1.-.52*shadow*smoothstep(-.2,.25,l);
    float rim = pow(1.-mu,3.8);
    col += rim*mix(vec3(.17,.35,.65),vec3(.70,.59,.32),smoothstep(-.25,.45,l));
    col += .15*pow(1.-mu,14.);
    gl_FragColor = vec4(col,1.);
  }`

const rings = `
  ${common}
  void main(){
    float r = length(pos.xz)/74.;
    float k = (r-1.12)/1.21;
    float pixel = fwidth(r);
    float a = mix(noise(vec3(145.*r,1.,1.)),.5,smoothstep(.003,.015,pixel));
    float b = noise(vec3(19.*r,1.,4.));
    float lines = .5+.5*cos(295.*r)*(1.-smoothstep(.004,.012,pixel));
    float light = .53+.2*a+.14*b+.13*lines;
    float opaque = .92*smoothstep(1.12,1.48,r)+.14;
    opaque *= 1.-.90*smoothstep(1.716,1.739,r)*(1.-smoothstep(1.792,1.805,r));
    opaque *= 1.-.93*smoothstep(2.015,2.025,r)*(1.-smoothstep(2.034,2.041,r));
    opaque *= 1.-.73*smoothstep(2.12,2.16,r);
    opaque += .56*exp(-pow(abs(r-2.236)*148.,2.));
    opaque *= smoothstep(1.125,1.19,r)*(1.-smoothstep(2.24,2.33,r));
    float alongSun = dot(pos,sun);
    float shadow = (1.-smoothstep(69.,77.,length(pos-sun*alongSun)))*step(alongSun,.0);
    vec3 col = mix(vec3(.85,.53,.36),vec3(1.17,1.04,.82),b*.54+.46*k);
    col = mix(col, vec3(.66,.79,1.),smoothstep(1.79,2.3,r)*.89);
    col *= light * (1.-.76*shadow);
    col += vec3(.1,.13,.16)*smoothstep(.9,1.,lines);
    gl_FragColor = vec4(col,clamp(opaque*(.8+.22*a),.0,1.));
  }`

const rock = `
  ${common}
  uniform vec3 tint;
  void main(){
    vec3 n = normalize(pos);
    vec3 p = n*7.;
    float v = fbm(p)+.4*fbm(p*4.)+.15*noise(p*29.);
    vec3 normal = normalize(n+.20*vec3(noise(p*6.)-.5,noise(p*9.)-.5,noise(p*12.)-.5));
    float l = dot(normal,vec3(-.72,.59,.36));
    float mu = max(0.,dot(normalize(cameraPosition-world),normalize(world-origin)));
    vec3 col = vec3(.049,.069,.139)+tint*max(0.,v-.26)*1.57*smoothstep(-.16,.74,l);
    col += vec3(.12,.21,.29)*pow(1.-mu,3.);
    gl_FragColor=vec4(col,1.);
  }`

export function planetaryScene() {
  const group = new Group()
  const time = { value:0 }
  const origin = { value:new Vector3() }
  const planet = new Group()
  planet.rotation.order = 'ZXY'
  planet.rotation.z = .34
  planet.rotation.x = .31
  planet.position.y = 8
  group.add(planet)
  const globe = new Mesh(new SphereGeometry(74,128,80),
    new ShaderMaterial({vertexShader:vertex,fragmentShader:atmosphere,uniforms:{time,origin}}))
  const disk = new Mesh(new RingGeometry(83,172,360).rotateX(Math.PI/2),
    new ShaderMaterial({vertexShader:vertex,fragmentShader:rings,side:DoubleSide,
      uniforms:{time,origin},transparent:true,depthWrite:false,forceSinglePass:true}))
  disk.renderOrder = 2
  planet.add(globe,disk)
  const glow = halo('#487dfd',385,.5)
  glow.position.set(-32,37,-100)
  group.add(glow)
  const rand = random(33), debris: number[] = []
  for (let i=0;i<3800;i++) {
    const a = rand()*Math.PI*2, r = 168+rand()**3*26
    debris.push(r*Math.cos(a),rand()**2*3-1.5,r*Math.sin(a))
  }
  const belt = new Points(new BufferGeometry().setAttribute('position',new Float32BufferAttribute(debris,3)),
    new PointsMaterial({color:'#ffe4cf',size:.66,transparent:true,opacity:.55,depthWrite:false}))
  planet.add(belt)
  const moons = [
    { p:[126,-67,54], r:15, color: [1.01,1.13,1.3] },
    { p:[-147,83,-94], r:12, color:[1.05,.94,.85] },
    { p:[88,110,-128], r:5.5, color:[.75,.9,1.] }
  ].map(({p,r,color})=>{
    const origin = { value:new Vector3() }
    const moon = new Mesh(new SphereGeometry(r,48,32),new ShaderMaterial({
      vertexShader:vertex,fragmentShader:rock,uniforms:{time,origin,tint:{value:new Vector3(...color)}}
    }))
    group.add(moon)
    return {moon,p,origin}
  })
  return { group, update(t: number) {
    time.value = t
    planet.getWorldPosition(origin.value)
    belt.rotation.y = .024*t
    for(const [i,{moon,p,origin}] of moons.entries()) {
      const a = .043*t*(i+1)
      moon.position.set(p[0]*Math.cos(a)+p[2]*Math.sin(a),p[1]+Math.sin(a)*16,p[2]*Math.cos(a)-p[0]*Math.sin(a))
      moon.getWorldPosition(origin.value)
    }
  }}
}
