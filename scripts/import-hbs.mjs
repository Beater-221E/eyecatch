// Convert this specific HBS V6 release locally. No model data is published.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { Parser } from 'mmd-parser'
import { Box3, Matrix4, Vector3 } from 'three'
import { restRotation } from '../src/scene/hbs-rest.js'
import { createMaterials } from './hbs-materials.mjs'
import { bakeLight } from './hbs-light.mjs'

const directory = process.argv[2]
if (!directory) throw Error('Usage: pnpm import:hbs <folder containing the three ZIPs>')
function archive(filename) {
  const data = readFileSync(join(directory,filename))
  return (name,optional=false)=>{
    const entries = unzipSync(data,{filter:f=>f.name.toLowerCase() === name.toLowerCase() && f.originalSize <= 96*1024*1024})
    const bytes = Object.values(entries)[0]
    if (!bytes && !optional) throw Error('Missing file '+name+' in '+filename)
    return bytes
  }
}
const packs = {
  source:archive('HBS_Hatsune_Miku_V6_-_MMD.zip'),
  sd:archive('_sdPBR__Material_Maps.zip'),
  ray:archive('_RAY__Material_Maps.zip')
}
const pmx = packs.source('HBS Hatsune Miku V6.pmx')
const model = new Parser().parsePmx(pmx.buffer,true)
const {vertexCount,faceCount,englishComment} = model.metadata
if (vertexCount !== 124315 || faceCount !== 221123 || model.materials.length !== 35)
  throw Error('Expected the original HBS Hatsune Miku V6 v1.0 release')

// Bake a single relaxed pose, not a timeline. PMX bind positions are absolute.
// Rotate about each pivot before applying the parent transform. Keep the legs
// and feet in bind position and clear the sleeves from the flared skirt.
function standingPose() {
  const matrices = []
  for (const bone of model.bones) {
    const [x,y,z] = bone.position
    const parent = matrices[bone.parentIndex]
    const turn = restRotation(bone.name)
    const matrix = parent?.clone() ?? new Matrix4()
    if (turn) matrix.multiply(new Matrix4().makeTranslation(x,y,z))
      .multiply(new Matrix4().makeRotationFromEuler(turn))
      .multiply(new Matrix4().makeTranslation(-x,-y,-z))
    matrices.push(matrix)
  }
  return matrices
}

const json = {
  asset:{version:'2.0',generator:'EyeCatch · HBS V6 static display',copyright:englishComment},
  scene:0, scenes:[{nodes:[0]}],nodes:[{name:'HBS Hatsune Miku V6',mesh:0}],
  meshes:[{primitives:[]}],materials:[],textures:[],images:[],accessors:[],bufferViews:[],buffers:[]
}
const chunks = []
let length = 0
function append(data) {
  const view = Buffer.from(data.buffer,data.byteOffset,data.byteLength)
  const start = length
  const padding = (4-view.length%4)%4
  chunks.push(view,Buffer.alloc(padding))
  length += view.length+padding
  return json.bufferViews.push({buffer:0,byteOffset:start,byteLength:view.length})-1
}
function attribute(data,type,components,bounds={}) {
  const view = append(data)
  return json.accessors.push({bufferView:view,type,count:data.length/components,componentType:5126,...bounds})-1
}
function addTexture(bytes,name,mimeType='image/png') {
  const source = json.images.push({name,mimeType,bufferView:append(bytes)})-1
  return {index:json.textures.push({source})-1}
}

const pose = standingPose()
const positions = new Float32Array(3*vertexCount)
const normals = new Float32Array(3*vertexCount)
const uv = new Float32Array(2*vertexCount)
const box = new Box3()
const point = new Vector3(), normal = new Vector3(), tmp = new Vector3()
for (const [i,v] of model.vertices.entries()) {
  point.set(0,0,0)
  normal.set(0,0,0)
  let sum = 0
  for (const [j,index] of v.skinIndices.entries()) {
    const weight = v.skinWeights[j]
    if (weight <= 0 || index < 0) continue
    point.addScaledVector(tmp.fromArray(v.position).applyMatrix4(pose[index]),weight)
    normal.addScaledVector(tmp.fromArray(v.normal).transformDirection(pose[index]),weight)
    sum += weight
  }
  if (!sum) throw Error('Missing skin weights at vertex '+i)
  point.multiplyScalar(.08/sum).toArray(positions,3*i)
  box.expandByPoint(point)
  normal.normalize().toArray(normals,3*i)
  uv.set(v.uv,2*i)
}
const attributes = {
  POSITION:attribute(positions,'VEC3',3,{min:box.min.toArray(),max:box.max.toArray()}),
  NORMAL:attribute(normals,'VEC3',3),TEXCOORD_0:attribute(uv,'VEC2',2),
  _HBS_LIGHT:attribute(bakeLight(positions,normals,model.faces),'VEC2',2,{componentType:5123,normalized:true})
}
let face = 0
for (const [material,part] of model.materials.entries()) {
  const indices = new Uint32Array(3*part.faceCount)
  for (let k=0;k<part.faceCount;k++) indices.set(model.faces[face++].indices,k*3)
  const accessor = json.accessors.push({bufferView:append(indices),componentType:5125,count:indices.length,type:'SCALAR'})-1
  json.meshes[0].primitives.push({attributes,material,indices:accessor})
}
if (face !== faceCount) throw Error('Material groups do not cover the mesh')
console.log('Mesh:',vertexCount,'vertices,',face,'triangles; packing PBR maps...')
json.materials = await createMaterials(model,packs,addTexture)
json.buffers.push({byteLength:length})
const meta = Buffer.from(JSON.stringify(json))
const padded = Buffer.concat([meta,Buffer.alloc((4-meta.length%4)%4,32)])
const header = Buffer.alloc(20)
header.write('glTF')
header.writeUInt32LE(2,4)
header.writeUInt32LE(28+padded.length+length,8)
header.writeUInt32LE(padded.length,12)
header.write('JSON',16)
const bin = Buffer.alloc(8)
bin.writeUInt32LE(length)
bin.write('BIN',4)
mkdirSync('.local',{recursive:true})
const output = join('.local','hbs-v6.glb')
writeFileSync(output,Buffer.concat([header,padded,bin,...chunks]))
console.log(output, json.textures.length,'textures,', (length/1048576).toFixed(1),'MiB')
