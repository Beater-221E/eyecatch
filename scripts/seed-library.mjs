// One-time local upgrade. Never run from the redistributable archive builder.
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,renameSync,statSync,writeFileSync} from 'node:fs'
import {resolve,join,dirname,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {unzipSync} from 'fflate'

const project=fileURLToPath(new URL('../',import.meta.url))
const root=resolve(project,'release/EyeCatch'),assets=join(root,'Assets')
const cache=resolve(project,'.cache')
const cap=192*1024*1024
let archive
function ensure(path) {
  if(!existsSync(path)) mkdirSync(path)
  const stat=lstatSync(path)
  if(!stat.isDirectory() || stat.isSymbolicLink()) throw Error('不支持目录链接 '+path)
}
for(const path of [resolve(project,'release'),root,assets,cache]) ensure(path)
function oldModel(file) {
  return [join(root,'Models',file),join(project,'.local',file)].find(existsSync)
}
function bytes(file) {
  if(!lstatSync(file).isFile() || statSync(file).size>cap) throw Error('素材类型或大小异常 '+file)
  return readFileSync(file)
}
// Keep the original package and author notes. Never extract into a live folder.
function unpack(data) {
  let count=0,size=0
  const names=new Set()
  return unzipSync(data,{filenameDecoder:raw=>new TextDecoder('shift_jis').decode(raw),filter:e=>{
    const path=e.name.replaceAll('\\','/')
    if(path.endsWith('/')) return false
    const key=path.normalize('NFC').toLowerCase()
    if(names.has(key) || path.split('/').some(p=>!p || /[<>:"|?*\x00-\x1f]|[. ]$/.test(p) ||
      /^(aux|nul|con|prn|com[0-9]|lpt[0-9])(\.|$)/i.test(p))) throw Error('无效或重复路径 '+path)
    names.add(key)
    size+=e.originalSize
    if(++count>4096 || size>cap) throw Error('素材包过大')
    return true
  }})
}
function saveOriginal(file) {
  if(!archive) archive=mkdtempSync(join(cache,'old-library-files-'))
  const target=join(archive,file.slice(root.length+1))
  mkdirSync(dirname(target),{recursive:true})
  if(existsSync(target)) throw Error('备份已存在 '+target)
  renameSync(file,target)
}
for(const [kind,name,old,main,example] of [
  ['Models','初音未来 V6 · 静态','hbs-v6.glb','hbs-v6.glb'],
  ['Models','初音未来 V6 · PMX','hbs-v6.zip'],
  ['Models','茶味式 · VRM','performer.vrm','performer.vrm'],
  ['Motions','ビビデバ','bibideba.vmd','bibideba.vmd'],
  ['Scenes','静夜','scene.json','scene.json','night-scene.json'],
  ['Presets','晨光','晨光.json','preset.json','morning-light.json']
]){
  const base=join(assets,kind)
  ensure(base)
  const dest=join(base,name),loose=join(base,old)
  const source=existsSync(loose)?loose:example?join(project,'docs',example):oldModel(old)
  if(!source || existsSync(dest)) {console.log('保留现状',name);continue}
  const parts=main?{[main]:bytes(source)}:unpack(bytes(source))
  if(!main && !Object.keys(parts).some(p=>/\.pmx$/i.test(p))) throw Error('未找到 PMX 模型')
  const staging=mkdtempSync(join(cache,'library-stage-'))
  for(const [path,data] of Object.entries(parts)) {
    const file=resolve(staging,path)
    if(!file.startsWith(staging+sep)) throw Error('无效路径 '+path)
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,data,{flag:'wx'})
    if(!readFileSync(file).equals(data)) throw Error('写入校验失败 '+path)
  }
  if(existsSync(dest)) throw Error('目标目录已存在 '+dest)
  renameSync(staging,dest)
  if(source===loose) saveOriginal(loose)
  console.log('已校验',kind+'/'+name,Object.keys(parts).length,'个文件')
}
const oldPreset=join(root,'morning-light.json'),preset=join(assets,'Presets/晨光/preset.json')
if(existsSync(oldPreset) && existsSync(preset) && bytes(oldPreset).equals(bytes(preset))) saveOriginal(oldPreset)
if(archive) console.log('旧版散文件备份',archive)
