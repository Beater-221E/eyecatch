import {
  AdditiveBlending, BufferGeometry, Color, DirectionalLight, Float32BufferAttribute, Group, Mesh, PlaneGeometry,
  Points, ShaderMaterial, Vector4
} from 'three'
import type { StagePlayer } from './performer.ts'
import { random } from './space.ts'
import { createFloor, createGallery } from './gallery.ts'
import { defaultProfile, sameProfile, type Background, type RenderProfile } from './render-profile.ts'
import type { Environment } from './environment.ts'
import { centered } from './position.ts'

const vertex = `
  varying vec2 p;
  void main() {
    p = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`
const common = `
  varying vec2 p;
  uniform float time;
  const float tau = 6.2831853;
  float line(float x, float size) {
    float px = max(.01, fwidth(x));
    return 1. - smoothstep(size-px*.5, size+px*.5, abs(x));
  }
  vec3 led(float x) {
    return mix(vec3(.18,.97,1.), vec3(.91,.43,1.), smoothstep(-120.,120.,x));
  }`

// One transparent LED wall behind the performer. The waveform, tick marks and
// the light spill are evaluated together, without screen-space post-processing.
const wall = common + `
  void main() {
    float r = length(p);
    float a = atan(p.y,p.x);
    float turn = a/tau - .025*time;
    float beat = .5+.5*cos(time*tau*2.);
    vec3 c = led(p.x);
    vec3 light = vec3(.11,.13,.32)*exp(-r*r/30000.);
    light += c * (.19+.04*beat)*exp(-abs(r-150.)*.042);
    float gaps = smoothstep(.01,.021,abs(fract(turn*4.+.25)-.5));
    light += c * (line(r-150.,1.25)*.87 + line(r-153.,.32)*.75)*gaps;
    light += c * line(r-140.,.4)*.33;
    light += c * line(r-164.,2.1)*step(.86,fract(120.*turn))*.55;
    light += c * line(r-172.,.82)*step(.7,fract(3.*turn+.4))*.72;
    float i = floor(abs(p.x)/6.);
    float amp = 4.+30.*pow(abs(sin(.34*i+time*2.7)*cos(i*.63-time*1.2)),1.6)+beat*4.;
    float y = abs(p.y+36.);
    float bar = abs(fract(abs(p.x)/6.)-.5);
    float mask = smoothstep(165.,205.,abs(p.x))*(1.-smoothstep(305.,435.,abs(p.x)));
    light += c * mask * ((1.-smoothstep(.12,.27,bar))*(1.-smoothstep(amp-1.,amp+1.,y))*.63
      + .18*exp(-y*.064));
    gl_FragColor = vec4(light,1.);
  }`
const floor = common + `
  void main() {
    float r = length(p);
    float a = atan(p.y,p.x);
    vec3 c = led(p.x*1.42);
    float edge = 1.-smoothstep(119.,121.,r);
    vec3 light = mix(vec3(.035,.05,.13),vec3(.12,.2,.34),smoothstep(42.,115.,r));
    light += c*(.18*exp(-abs(r-106.)*.18)+.21*smoothstep(106.,120.,r));
    light *= 1.-.86*exp(-dot(p*vec2(.027,.062),p*vec2(.027,.062)));
    light += c * (line(r-116.,1.7)+line(r-105.,.65)+line(r-87.,.42)*.36);
    light += c * line(r-98.,1.8)*step(.83,fract(80.*a/tau+time*.55))*.58;
    gl_FragColor = vec4(light,edge);
  }`

function sparks(time: {value:number}) {
  const rand = random(39)
  const positions: number[] = [], colors: number[] = []
  for (let i=0;i<224;i++) {
    const side = rand() > .5 ? -1 : 1
    const z = rand()*361-240
    positions.push(side*((z > -40 ? 87 : 48)+rand()*237),rand()*310-155,z)
    const color = new Color(side<0 ? '#64fff6' : '#ffa0fe').lerp(new Color(0xffffff),rand()*.72)
    colors.push(color.r,color.g,color.b)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(positions,3))
  geo.setAttribute('tint',new Float32BufferAttribute(colors,3))
  const material = new ShaderMaterial({
    uniforms:{ time, pixels:{value:1} },
    transparent:true, blending:AdditiveBlending, depthWrite:false,
    vertexShader:`
      uniform float time;
      uniform float pixels;
      attribute vec3 tint;
      varying vec3 color;
      void main() {
        float wave = time*1.45+position.x;
        vec3 pt = position+vec3(4.*sin(wave*.42),9.*cos(wave*.57),0.);
        gl_Position = projectionMatrix*modelViewMatrix*vec4(pt,1.);
        float size = 1.3+8.*pow(abs(sin(position.x*3.)),16.);
        gl_PointSize = clamp(size*pixels*projectionMatrix[1][1]/gl_Position.w,1.5,62.);
        color = tint*(.57+.36*sin(wave));
      }`,
    fragmentShader:`
      varying vec3 color;
      void main() {
        vec2 p = abs(gl_PointCoord-.5);
        float star = 1.-smoothstep(.125,.195,p.x+p.y);
        gl_FragColor = vec4(color,star+.28*exp(-dot(p,p)*15.));
      }`
  })
  const points = new Points(geo,material)
  const viewport = new Vector4()
  points.onBeforeRender = renderer=>{
    material.uniforms.pixels.value = renderer.getViewport(viewport).height * renderer.getPixelRatio()
  }
  return points
}

function createStage() {
  const time = {value:0}
  const screen = new Mesh(new PlaneGeometry(940,620),new ShaderMaterial({
    uniforms:{ time }, vertexShader:vertex, fragmentShader:wall,
    transparent:true, blending:AdditiveBlending, depthWrite:false
  }))
  screen.position.set(0,5,-158)
  screen.renderOrder = -8
  const deck = new Mesh(new PlaneGeometry(244,244),new ShaderMaterial({
    uniforms:{ time }, vertexShader:vertex, fragmentShader:floor, transparent:true, depthWrite:false
  }))
  deck.rotation.x = -Math.PI/2
  deck.position.y = -105
  deck.renderOrder = -6
  const lights = new Group()
  lights.add(screen,sparks(time))
  return {deck,lights,screen,time}
}

export function createConcert() {
  const group = new Group()
  const rim = new DirectionalLight(0x88dcff,2.45)
  rim.position.set(-250,120,-190)
  const bounce = new DirectionalLight(0xffcffb,1.05)
  bounce.position.set(230,65,90)
  const placement = new Group()
  const scenery = new Group()
  group.add(scenery,rim,bounce,placement)
  let gallery: Group | undefined
  let floor: ReturnType<typeof createFloor> | undefined
  let stage: ReturnType<typeof createStage> | undefined
  let environment:Environment|undefined
  let lastBackground:string|undefined, applied:RenderProfile|undefined
  let backdropWidth=0,backdropHeight=0,lastWidth=0,lastHeight=0,lastScale=0
  rim.visible = bounce.visible = false
  return {
    group, placement, scenery, player:undefined as StagePlayer | undefined, motion:3, size:1, depth:12, turn:0,
    background:'gallery' as Background,profile:defaultProfile(),position:{...centered},
    rate:1,repeat:true,viewHeight:280,viewWidth:400,
    get duration() { return Math.round((this.player?.duration(this.motion) ?? 0)*1000) },
    get cel() { return this.profile.style==='cel' },
    set cel(value:boolean) { this.profile=defaultProfile(value) },
    get studio() { return !!environment || (!!this.player && this.background!=='stage') },
    get environment() { return environment },
    setEnvironment(next?:Environment) {
      environment?.dispose()
      environment=next
      if(next) scenery.add(next.group)
      lastBackground=undefined
    },
    // Screen-plane coordinates in mm, projected onto the performer's depth
    // from the neutral viewpoint. Independent of the current tracking sample.
    place(x:number,y:number) {
      const k=(1-this.depth/500)/group.scale.x
      placement.position.set(x*k,y*k,0)
    },
    fitBackdrop(width:number,height:number,behind:number) {
      scenery.position.z=behind/group.scale.x
      backdropWidth=width
      backdropHeight=height
      lastBackground=undefined
    },
    update(t: number) {
      group.position.z = this.depth
      this.place(this.position.x*this.viewWidth*group.scale.x/100,this.position.y*this.viewHeight*group.scale.y/100)
      const studio = this.studio
      const kind=environment?'external':studio?this.background:'stage'
      if(!applied || !sameProfile(this.profile,applied)) {
        rim.intensity=2.45*this.profile.rim/55
        this.player?.cel?.apply(this.cel,this.profile)
        applied={...this.profile}
      }
      const offset = -Math.max(0,this.size-1)*216 + Math.min(1,Math.max(0,this.size-1))*
        Math.max(0,(this.viewHeight-280)*.42)
      // Keep the window at a fixed height while framing the portrait.
      group.position.y = studio ? 0 : offset*group.scale.y
      if(lastBackground!==kind || lastWidth!==this.viewWidth || lastHeight!==this.viewHeight || lastScale!==group.scale.y) {
        lastBackground=kind
        lastWidth=this.viewWidth
        lastHeight=this.viewHeight
        lastScale=group.scale.y
        if(!studio && !stage) {
          stage=createStage()
          placement.add(stage.deck)
          scenery.add(stage.lights)
        }
        if(stage) {
          stage.lights.visible=stage.deck.visible=!studio
          stage.screen.scale.setScalar(Math.max(1,backdropWidth/940,backdropHeight/620))
        }
        if(studio && !floor) {
          floor=createFloor()
          placement.add(floor.mesh)
        }
        if(floor) {
          floor.mesh.visible=studio && !!this.player
          floor.solid(environment?.solidFloor??true)
        }
        if(kind==='gallery' && !gallery) {
          gallery=createGallery()
          scenery.add(gallery)
        }
        if(gallery) gallery.visible=kind==='gallery'
        if(gallery?.visible) for(const layer of gallery.children) {
          const perspective=1-layer.position.z*lastScale/500
          layer.scale.setScalar(Math.max(1,(backdropWidth||perspective*lastWidth)/1350,
            (backdropHeight||perspective*lastHeight)/610))
        }
        const perspective=1+370*lastScale/500
        environment?.fit(backdropWidth||perspective*lastWidth,backdropHeight||perspective*lastHeight)
      }
      if(!studio && stage) stage.time.value=t
      this.player?.update(t,this.motion,this.size)
      if (this.player) {
        const yaw=this.turn*Math.PI/180
        this.player.mount.rotation.y = yaw
        if (studio && floor) {
          this.player.mount.position.y+=offset
          floor.mesh.position.y=-104.1+offset
          floor.mesh.rotation.set(-Math.PI/2,yaw,0,'YXZ')
          floor.mesh.scale.setScalar(this.size)
          floor.placeFeet('feet' in this.player && this.duration>0?this.player.feet:undefined)
        }
      }
    },
    replace(player: StagePlayer) {
      this.player?.dispose()
      this.player = player
      lastBackground=applied=undefined
      rim.visible = true
      bounce.visible = !!player.cel && !player.cel.generic
      placement.add(player.mount)
    }
  }
}
