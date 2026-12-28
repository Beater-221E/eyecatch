import {
  AmbientLight, BoxGeometry, Color, DirectionalLight, EdgesGeometry, Group, IcosahedronGeometry,
  LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, PointLight, Scene,
  SphereGeometry, TorusGeometry
} from 'three'
import { halo, planetaryScene, starfield } from './space.ts'
import { createConcert } from './concert.ts'
import type { Topology } from '../core/types.ts'

export const sceneNames = ['星环漫游','量子轨道','深度网格','角色舞台']
export const concertId = 3

function orbits() {
  const group = new Group()
  const sphere = new SphereGeometry(1,56,36)
  const core = new Mesh(sphere,new MeshStandardMaterial({color:'#62cdff',metalness:.54, roughness:.25,
    emissive:'#14427c'}))
  core.scale.setScalar(39)
  group.add(core,halo('#427fff',238,.84))
  const tracks = ['#61e8ff','#7d91ff','#ffa781','#f061e9'].map((color,i) => {
    const ring = new Group()
    const radius = 80+i*13
    const hoop = new Mesh(new TorusGeometry(radius,.68,12,192),
      new MeshStandardMaterial({color,emissive:color,emissiveIntensity:1.25}))
    const ball = new Mesh(sphere,new MeshStandardMaterial({color,emissive:color,emissiveIntensity:.42,roughness:.25}))
    ball.scale.setScalar(8)
    const light = halo(color,55,.9)
    ring.add(hoop,ball,light)
    ring.rotation.order = 'ZXY'
    ring.rotation.z = i*Math.PI/4
    ring.rotation.x = 1.15
    group.add(ring)
    return { ball,light,radius }
  })
  return { group, update(t: number) {
    group.rotation.y = t*.2
    for(const [i,{ball,light,radius}] of tracks.entries()) {
      const a = t*.72+i*4
      ball.position.set(Math.cos(a)*radius,Math.sin(a)*radius,0)
      light.position.copy(ball.position)
    }
  }}
}

function room() {
  const group = new Group()
  const wire = new LineBasicMaterial({color:'#5c95fc',opacity:.50,transparent:true})
  for(let z=60;z>=-480;z-=60) {
    const frame = new LineSegments(new EdgesGeometry(new BoxGeometry(370,234,60)),wire)
    frame.position.z = z
    group.add(frame)
  }
  const poly = new Mesh(new IcosahedronGeometry(62),
    new MeshStandardMaterial({color:'#5376fc',metalness:.32,roughness:.26,flatShading:true}))
  poly.add(new LineSegments(new EdgesGeometry(poly.geometry),new LineBasicMaterial({color:'#81efff'})))
  group.add(poly)
  for (let i=0;i<10;i++) {
    const dot = new Mesh(new BoxGeometry(19,19,19),
      new MeshStandardMaterial({color:'#ffa557',emissive:'#963920'}))
    dot.position.set(i%2 ? -115 : 115,i%4<2 ? -47 : 47,128-i*60)
    group.add(dot)
  }
  return { group, update(t: number) { poly.rotation.set(t*.24, t*.33, .12) }}
}

export function createWorld() {
  const scene = new Scene()
  // Cameras and visibility change between panels and passes. Model transforms
  // do not. Traverse the live skeleton only once, after sampling its pose.
  scene.matrixWorldAutoUpdate=false
  const key = new DirectionalLight(0xffffff,3.2)
  key.position.set(-100,150,220)
  const fill = new PointLight(0x7c62ff,120000)
  fill.position.set(120,60,-110)
  const concert = createConcert()
  const factories = [planetaryScene,orbits,room]
  type View={group:Group,update:(seconds:number)=>void}
  const models:View[]=[]
  models[concertId]=concert
  const ambient = new AmbientLight(0xadcfff,.65)
  const stars = new Group()
  const daylight = new Color(0xc2cfe2)
  const plain = new Color(0xe4e5ef)
  scene.add(stars,key,fill,ambient)
  let current:View|undefined
  let scale=1,revision=0,lastExposure=-1,lastWarmth=-1
  return { scene,concert,stars,
    get extraEnvironment() {return !!concert.environment},
    async setEnvironment(file?:File) {
      const request=++revision
      const next=file?await (await import('./environment.ts')).loadEnvironment(file):undefined
      // A later selection (including a built-in) always wins a slow decode.
      if(request!==revision) {next?.dispose();return}
      if(scene.background===concert.environment?.background) scene.background=null
      concert.setEnvironment(next)
    },
    fit(t: Topology) {
      // Fit the example content once to the entire installation, never per window.
      let min = Infinity, max = -Infinity, bottom = Infinity, top = -Infinity
      for (const s of t.surfaces) for (const p of s.corners) {
        min = Math.min(min,p[0])
        max = Math.max(max,p[0])
        bottom = Math.min(bottom,p[1])
        top = Math.max(top,p[1])
      }
      scale = Math.max(.01, Math.min(1,(max-min)/370))
      if(current && current!==concert) current.group.scale.setScalar(scale)
      const fitting=Math.max(.01,Math.min((max-min)/210,(top-bottom)/280,1.85))
      concert.group.scale.setScalar(fitting)
      concert.viewHeight=(top-bottom)/fitting
      concert.viewWidth=(max-min)/fitting
    },
    update(id: number, ms: number) {
      const live = id === concertId
      const view=models[id]??=factories[id]()
      if (current !== view) {
        // Invisible branches still traverse their transforms every render.
        // Keep only the active example attached, retaining its cached assets.
        current?.group.removeFromParent()
        scene.add(view.group)
        if(!live) {
          view.group.scale.setScalar(scale)
          key.intensity=3.2
          key.color.setHex(0xffffff)
          lastExposure=lastWarmth=-1
        }
        ambient.color.set(live ? 0xfff5f2 : 0xadcfff)
        ambient.intensity = live ? 1.15 : .65
        fill.visible = !live
        current = view
      }
      const studio = live && concert.studio
      if(live) {
        const {exposure,warmth}=concert.profile
        if(exposure!==lastExposure || warmth!==lastWarmth) {
          key.intensity=1.7*(.35+exposure*.013)
          key.color.setRGB(1+(warmth-50)*.005,1,1-(warmth-50)*.005)
          lastExposure=exposure
          lastWarmth=warmth
        }
      }
      stars.visible = !studio
      if(stars.visible && !stars.children.length) stars.add(starfield())
      scene.background = studio ? concert.environment?.background ??
        (concert.background==='plain' ? plain : daylight) : null
      view.update(ms/1000)
      scene.updateMatrixWorld()
    }
  }
}
