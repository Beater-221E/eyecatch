import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, existsSync, writeFileSync, readFileSync, copyFileSync, cpSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import sharp from 'sharp'
import {checkWebFile} from './public-assets.mjs'

if (process.platform!=='win32') throw Error('请在 Windows x64 上构建桌面版')
const version='1.0.4402.50'
const hash='ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
const archive=resolve('.cache','webview2.'+version+'.zip')
const out=resolve(process.argv.includes('--side-by-side')?'release/EyeCatch-2.2':'release/EyeCatch')
const examples={'Assets/Presets/晨光/preset.json':'docs/morning-light.json','Assets/Scenes/静夜/scene.json':'docs/night-scene.json'}
const folders=['Models','Motions','Scenes','Presets'].map(name=>'Assets/'+name)
const csc=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')
mkdirSync('.cache',{recursive:true})
mkdirSync(out,{recursive:true})
for(const folder of folders) mkdirSync(join(out,folder),{recursive:true})
if(!existsSync(archive)) {
  const response=await fetch('https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/'+version+'/microsoft.web.webview2.'+version+'.nupkg')
  if(!response.ok) throw Error('WebView2 SDK '+response.status)
  const bytes=Buffer.from(await response.arrayBuffer())
  if(createHash('sha256').update(bytes).digest('hex')!==hash) throw Error('WebView2 SDK 下载异常')
  writeFileSync(archive,bytes)
}
const bytes=readFileSync(archive)
if(createHash('sha256').update(bytes).digest('hex')!==hash) throw Error('WebView2 SDK 校验失败')
const wanted=['lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll',
  'runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt']
const entries=unzipSync(bytes,{filter:e=>wanted.includes(e.name)})
for(const path of wanted) writeFileSync(join(out,path.split('/').pop()),entries[path])

// Windows .ico with multiple PNG resolutions, including high-DPI tray assets.
const sizes=[16,20,24,32,40,48,64,128,256]
const header=Buffer.alloc(6+16*sizes.length)
header.writeUInt16LE(1,2)
header.writeUInt16LE(sizes.length,4)
const images=[]
let offset=header.length
for(const [i,size] of sizes.entries()) {
  const png=await sharp('public/icon.svg',{density:600}).resize(size,size).png().toBuffer()
  const p=6+i*16
  header[p]=header[p+1]=size%256
  header.writeUInt16LE(1,p+4)
  header.writeUInt16LE(32,p+6)
  header.writeUInt32LE(png.length,p+8)
  header.writeUInt32LE(offset,p+12)
  images.push(png)
  offset+=png.length
}
writeFileSync('.cache/EyeCatch.ico',Buffer.concat([header,...images]))
const result=spawnSync(csc,['/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
  '/win32manifest:'+resolve('desktop/app.manifest'),'/win32icon:'+resolve('.cache/EyeCatch.ico'),'/out:'+join(out,'EyeCatch.exe'),
  '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/reference:System.IO.Compression.dll',
  '/reference:'+join(out,'Microsoft.Web.WebView2.Core.dll'),'/reference:'+join(out,'Microsoft.Web.WebView2.WinForms.dll'),
  resolve('desktop/MonitorInfo.cs'),resolve('desktop/WindowsDesktop.cs'),resolve('desktop/AssetLibrary.cs'),resolve('desktop/Program.cs')],{stdio:'inherit'})
if(result.status!==0) throw result.error??Error('桌面程序编译失败')
if(!process.argv.includes('--native-only')) {
  for(const page of ['wallpaper.html','desktop.html']) if(!existsSync('dist/'+page)) throw Error('请先构建网页')
  cpSync('dist',join(out,'web'),{recursive:true})
  for(const [file,source] of Object.entries(examples)) {
    const path=join(out,file)
    if(existsSync(dirname(path))) continue
    mkdirSync(dirname(path),{recursive:true})
    copyFileSync(source,path)
  }
  copyFileSync('docs/wallpaper.md',join(out,'使用说明.md'))
}
if(!process.argv.includes('--native-only') && !process.argv.includes('--no-zip')) {
  // Only package the current build. Never traverse Assets, Models, .local or WebView data.
  const files={}
  for(const folder of folders) files['EyeCatch/'+folder]={}
  for(const [file,source] of Object.entries(examples)) files['EyeCatch/'+file]=readFileSync(source)
  for(const name of ['EyeCatch.exe','使用说明.md',...wanted.map(s=>s.split('/').pop())])
    files['EyeCatch/'+name]=readFileSync(join(out,name))
  for(const file of readdirSync('dist',{recursive:true,withFileTypes:true})) {
    if(file.isSymbolicLink()) throw Error('构建目录不支持链接')
    if(!file.isFile()) continue
    const source=join(file.parentPath,file.name)
    const name=source.slice(5).replaceAll('\\','/')
    const data=readFileSync(source)
    checkWebFile(name,data)
    files['EyeCatch/web/'+name]=data
  }
  writeFileSync(resolve('release/EyeCatch-Windows-x64.zip'),zipSync(files,{level:6}))
}
console.log(join(out,'EyeCatch.exe'))
