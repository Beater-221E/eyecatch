import { defineConfig, type Connect } from 'vite'
import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {glue,wasm} from './scripts/ammo.mjs'
import {checkPublicDirectory} from './scripts/public-assets.mjs'

// Keep the owner's avatar out of public/, builds, offline precaching and LAN clients.
function localAvatar(server: { middlewares: Connect.Server }) {
  const path = fileURLToPath(new URL('./.local/',import.meta.url))
  const models = new Map([
    ['/__eyecatch/performer.vrm',join(path,'performer.vrm')],
    ['/__eyecatch/hbs-v6.glb',join(path,'hbs-v6.glb')]
  ])
  server.middlewares.use((req,res,next)=>{
    const file = models.get(req.url ?? '')
    const listing = req.url === '/__eyecatch/models.json'
    if (!file && !listing) return next()
    const loopback = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')
    const host = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    if (!loopback || !host || req.method !== 'GET' || req.headers['sec-fetch-site'] !== 'same-origin' ||
        (file && !existsSync(file))) {
      res.statusCode = 404
      return res.end()
    }
    if (!file) {
      res.setHeader('Content-Type','application/json')
      return res.end(JSON.stringify({hbs:existsSync(join(path,'hbs-v6.glb')),vrm:existsSync(join(path,'performer.vrm'))}))
    }
    res.setHeader('Content-Type','model/gltf-binary')
    createReadStream(file).on('error',()=>res.destroy()).pipe(res)
  })
}

// Preserve the upstream filenames required by FilesetResolver in dev and in production.
const root = dirname(fileURLToPath(import.meta.resolve('@mediapipe/tasks-vision')))
const assets = new Map<string,string>([['vision/vision_bundle.mjs',join(root,'vision_bundle.mjs')]])
const ammo=new Map<string,string|Buffer>([['assets/ammo-184.js',glue],['assets/ammo-184.wasm',wasm]])
for (const name of readdirSync(join(root,'wasm'))) {
  if (/^vision_wasm_(nosimd_)?internal\.(wasm|js)$/.test(name))
    assets.set('vision/'+name, join(root,'wasm',name))
}

export default defineConfig({
  optimizeDeps:{ include:['three-stdlib','three/addons/loaders/BVHLoader.js'] },
  server: {
    fs:{deny:['.env','.env.*','.npmrc','*.{crt,pem,pfx,key}','**/.git/**','**/.local/**','**/.cache/**','**/release/**','**/test-results/**','*.vrm']},
    watch:{ignored:['**/release/**','**/.cache/**','**/.local/**','**/test-results/**']}
  },
  plugins: [{
    name: 'private-performer',
    configResolved(config) {
      if(config.publicDir) checkPublicDirectory(config.publicDir)
    },
    configureServer: localAvatar,
    configurePreviewServer: localAvatar
  },{
    name: 'local-landmarker',
    configureServer(server) {
      server.middlewares.use((req,res,next) => {
        // Vite appends ?import when loading the physics module in development.
        const name=req.url?.slice(1).split('?',1)[0]??''
        const path=assets.get(name),body=ammo.get(name)
        if (!path && !body) return next()
        res.setHeader('Content-Type',name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
        if(path) createReadStream(path).pipe(res)
        else res.end(body)
      })
    },
    generateBundle() {
      for(const [fileName,source] of ammo) this.emitFile({type:'asset',fileName,source})
      for (const [fileName,path] of assets)
        this.emitFile({ type:'asset', fileName, source:readFileSync(path) })
    }
  }],
  build: {
    chunkSizeWarningLimit: 650,
    rollupOptions: { input: {
      index:join(process.cwd(),'index.html'),
      desktop:join(process.cwd(),'desktop.html'),
      wallpaper:join(process.cwd(),'wallpaper.html')
    } }
  }
})
