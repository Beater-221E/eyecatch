import {
  AmbientLight, Box3, Camera, Color, DirectionalLight, EquirectangularReflectionMapping,
  Group, Light, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Texture,
  TextureLoader, Vector3, type Object3D
} from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {VRMUtils} from '@pixiv/three-vrm'
import {localManager} from './local-model.ts'
import {environmentPackage, type EnvironmentPackage} from './environment-package.ts'
import type {Bundle} from './assets.ts'

// A stage has no player, motion clock or camera. Even a flat horizontal mesh
// is valid. Centre the ground at the actor's feet and keep the near edge behind
// the portrait plane so a room's front wall cannot cover the viewer.
async function loadStage(group:Group,bundle:Bundle,options:EnvironmentPackage['options']) {
  const resources=localManager(bundle)
  const {manager}=resources
  const {name,data}=bundle
  try {
    let root:Object3D
    let badImage=false
    if(/\.pm[dx]$/i.test(name)) {
      const {loadMmd}=await import('./mmd.ts')
      const {mesh,rig}=await loadMmd(data,name,manager)
      rig.dispose()
      root=mesh
    } else {
      manager.onError=()=>{badImage=true}
      root=(await new GLTFLoader(manager).parseAsync(data,'')).scene
    }
    const stage=new Group()
    group.add(stage)
    stage.add(root)
    if(resources.missing || badImage) throw Error('场景贴图或数据缺失，请将相关文件按原目录放入同一素材包')
    const ignored:Object3D[]=[]
    root.traverse(node=>{
      if(node instanceof Camera || node instanceof Light) ignored.push(node)
      node.updateMatrix()
      node.matrixAutoUpdate=false
    })
    for(const node of ignored) {
      // Preserve any mesh children attached to a camera or light.
      const parent=node.parent!
      for(const child of [...node.children]) parent.attach(child)
      node.removeFromParent()
    }
    stage.rotation.y=(options.rotation??0)*Math.PI/180
    stage.updateMatrixWorld(true)
    const bounds=new Box3().setFromObject(stage)
    const size=bounds.getSize(new Vector3())
    const extent=Math.max(size.x/1100,size.y/620,size.z/1100)
    if(!Number.isFinite(extent) || extent<=0) throw Error('舞台没有可见的几何体')
    const k=(options.scale??1)/extent
    const [x,y,z]=options.position??[0,0,0]
    stage.scale.setScalar(k)
    stage.position.set(x-(bounds.min.x+bounds.max.x)*k/2,y-104-bounds.min.y*k,z-8-bounds.max.z*k)
  } finally { resources.dispose() }
}

async function loadBackground({name,data}:Pick<Bundle,'name'|'data'>) {
  const url=URL.createObjectURL(new Blob([data]))
  try {
    if(/\.(hdr|exr)$/i.test(name)) {
      const loader=/\.hdr$/i.test(name)
        ? new (await import('three/addons/loaders/HDRLoader.js')).HDRLoader()
        : new (await import('three/addons/loaders/EXRLoader.js')).EXRLoader()
      const sky=await loader.loadAsync(url)
      sky.mapping=EquirectangularReflectionMapping
      return sky
    }
    const map=await new TextureLoader().loadAsync(url)
    map.colorSpace=SRGBColorSpace
    // One plane for the installation, never a separate crop for each panel.
    const plane=new Mesh(new PlaneGeometry(map.image.width/map.image.height,1),
      new MeshBasicMaterial({map,depthWrite:false,toneMapped:false}))
    plane.position.z=-370
    plane.renderOrder=-100
    return plane
  } finally { URL.revokeObjectURL(url) }
}

export async function loadEnvironment(file:File) {
  const {options,model,image}=await environmentPackage(file)
  const group=new Group()
  let background:Color|Texture=new Color(!image && options.background || 0xc2cfe2)
  let plane:Mesh<PlaneGeometry>|undefined
  function dispose() {
    group.removeFromParent()
    if(background instanceof Texture) background.dispose()
    // GLTFLoader may use ImageBitmap. Texture.dispose releases GPU storage only.
    group.traverse(node=>{
      if(!(node instanceof Mesh)) return
      for(const material of [node.material].flat()) {
        for(const prop of Object.values(material)) if(prop instanceof Texture) prop.image?.close?.()
      }
    })
    VRMUtils.deepDispose(group)
  }
  try {
    if(model) await loadStage(group,model,options)
    if(image) {
      const sky=await loadBackground(image)
      if(sky instanceof Texture) background=sky
      else group.add(plane=sky)
    }
    // Desktop hides scenery for its portrait pass, including these extra lights.
    if(options.lighting) {
      const {color='#ffffff',intensity=1,ambient=0}=options.lighting
      const sun=new DirectionalLight(color,intensity)
      sun.position.set(-100,180,140)
      group.add(sun,new AmbientLight(color,ambient))
    }
    return {group,background,solidFloor:options.floor??false,dispose,
      fit(width:number,height:number) {
        if(plane) plane.scale.setScalar(Math.max(width/plane.geometry.parameters.width,height))
      }
    }
  } catch (error) {
    dispose()
    if(error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) throw error
    throw Error('场景读取失败，请检查文件格式、贴图和依赖文件')
  }
}
export type Environment=Awaited<ReturnType<typeof loadEnvironment>>
