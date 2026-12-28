import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {checkPublicDirectory,checkWebFile} from '../scripts/public-assets.mjs'

test('the Windows executable and application manifest match the package version',()=>{
  const {version}=JSON.parse(readFileSync('package.json','utf8'))
  const host=readFileSync('desktop/Program.cs','utf8')
  assert.ok(host.includes('AssemblyInformationalVersion("'+version+'")'))
  for(const key of ['AssemblyVersion','AssemblyFileVersion'])
    assert.ok(host.includes(key+'("'+version+'.0")'))
  assert.ok(readFileSync('desktop/app.manifest','utf8').includes('version="'+version+'.0"'))
})

test('public files and the bundled animation samples pass the release checks',()=>{
  checkPublicDirectory('public')
  for(const name of ['dance','idle','talking']) {
    const path='motions/'+name+'.vrma'
    checkWebFile(path,readFileSync('public/'+path))
  }
})

test('the desktop archive rejects personal assets and replaced samples',()=>{
  const data=Buffer.from('private test fixture')
  for(const path of ['motions/idle.vrma','motions/new.vrma','other/dance.vrma','profile.json',
    'assets/avatar.pmx','local.zip','camera.png','desktop.log','.env','face_landmarker.task'])
    assert.throws(()=>checkWebFile(path,data),/公开资源/)
})
