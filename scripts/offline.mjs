import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const digest = createHash('sha256')
const files = readdirSync('dist',{recursive:true,withFileTypes:true}).filter(f=>f.isFile() && f.name!=='sw.js')
  .map(file=>join(file.parentPath,file.name).slice(4).replaceAll('\\','/')).sort()
for (const path of files) digest.update(path).update(readFileSync('dist'+path))
const version = 'eyecatch-'+digest.digest('hex').slice(0,16)

writeFileSync('dist/sw.js',`
const version = ${JSON.stringify(version)}
const assets = ${JSON.stringify(files)}
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(version).then(cache=>cache.addAll(assets)))
})
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('eyecatch-') && k!==version)
    .map(k=>caches.delete(k)))).then(()=>self.clients.claim()))
})
self.addEventListener('fetch',event=>{
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || event.request.method !== 'GET') return
  const key = url.pathname === '/' ? '/index.html' : url.pathname
  if (assets.includes(key)) event.respondWith(caches.open(version).then(cache=>cache.match(key))
    .then(hit=>hit || fetch(event.request)))
})
`)
