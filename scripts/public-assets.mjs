import {createHash} from 'node:crypto'
import {readdirSync,readFileSync} from 'node:fs'
import {join,relative,sep} from 'node:path'

// Vite copies public/ even when Git ignores a file. Check both the source
// directory and the final archive so local imports cannot slip into a release.
const standardFiles=new Set(['face-worker.js','icon.svg','icon-192.png','icon-512.png','manifest.webmanifest'])
const samples=new Map([
  ['face_landmarker.task','64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'],
  ['motions/dance.vrma','b8d6a637bb842166a3c604315bfc3a69baf074f76be51013f0d072c8b9ab2e79'],
  ['motions/idle.vrma','6a5c20c0ab927a7f87c923b82113fb677cf9315f5b0cbe3d1de4586ae4a0a925'],
  ['motions/talking.vrma','d3fa9c2f467c869a299b0d85d234b297ee643d00198de5db7284fa4e3d4ceec0']
])

function checkAsset(name,bytes) {
  if(standardFiles.has(name)) return
  const hash=samples.get(name)
  if(!hash || createHash('sha256').update(bytes).digest('hex')!==hash)
    throw Error('未登记或已被替换的公开资源，请检查 '+name)
}

export function checkPublicDirectory(root) {
  const required=new Set([...standardFiles,...samples.keys()])
  for(const entry of readdirSync(root,{recursive:true,withFileTypes:true})) {
    const path=join(entry.parentPath,entry.name)
    const name=relative(root,path).split(sep).join('/')
    if(entry.isDirectory() && name==='motions') continue
    if(!entry.isFile() || !required.delete(name)) throw Error('请将私人文件移出 public/，检查 '+name)
    checkAsset(name,readFileSync(path))
  }
  if(required.size) throw Error('缺少公开资源 '+[...required].join(', '))
}

export function checkWebFile(name,bytes) {
  if(['index.html','desktop.html','wallpaper.html','sw.js'].includes(name)) return
  if(/^assets\/[\w.-]+\.(js|css|wasm)$/.test(name)) return
  if(/^vision\/(vision_bundle\.mjs|vision_wasm_(nosimd_)?internal\.(js|wasm))$/.test(name)) return
  checkAsset(name,bytes)
}
