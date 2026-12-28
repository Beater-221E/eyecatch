import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {checkPublicDirectory,checkWebFile} from '../scripts/public-assets.mjs'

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
