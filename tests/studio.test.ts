import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advance, clockText } from '../src/scene/playback.ts'
import { defaultProfile, parseProfile } from '../src/scene/render-profile.ts'
import { isFrame, Playback } from '../src/session/session.ts'
import { assetPath, localBundle } from '../src/scene/assets.ts'
import { zipSync } from 'fflate'

test('play once stops at the last frame and looping carries the overrun, even across multiple periods',()=>{
  assert.equal(advance(975,80,1000,2,false),1000)
  assert.equal(advance(975,80,1000,2,true),135)
  assert.equal(advance(975,4000,1000,.5,true),975)
  assert.equal(advance(475,100,0,2,true),575)
  assert.equal(advance(475,-20,1000,.5,true),475)
  assert.equal(clockText(719902),'11:59.9')
})

test('only versioned, bounded data profiles can be imported or synchronized',()=>{
  const profile=defaultProfile()
  assert.deepEqual(parseProfile('\uFEFF'+JSON.stringify(profile)),profile)
  const legacy={...profile,version:1}
  assert.deepEqual(parseProfile(JSON.stringify(legacy)),profile)
  assert.deepEqual(parseProfile(JSON.stringify({...legacy,background:'stage'})),profile)
  for(const changes of [{background:'url'},{background:null},{shader:'file'}])
    assert.throws(()=>parseProfile(JSON.stringify({...legacy,...changes})))
  const frame={sceneId:3,eye:[0,0,500] as [number,number,number],paused:false,t:970,topologyRevision:1}
  const stage={motion:1,depth:0,size:1.1,rate:1.5,repeat:true,duration:1000,profile}
  assert.ok(isFrame({...frame,stage}))
  for(const changes of [{version:3},{background:'gallery'},{exposure:123},{rim:3.5},{eyes:'55'},{shader:'script'},{background:'url'}, {hair:undefined}]) {
    const bad=JSON.stringify({...profile,...changes})
    assert.throws(()=>parseProfile(bad))
    assert.ok(!isFrame({...frame,stage:{...stage,profile:JSON.parse(bad)}}))
  }
  for(const invalid of [{background:JSON.parse('"url"')},{duration:-3},{rate:.9},{repeat:JSON.parse('0')}])
    assert.ok(!isFrame({...frame,stage:{...stage,...invalid}}))
  const playback=new Playback()
  playback.push({...frame,stage},100)
  assert.equal(playback.at(200)?.t,120)
  playback.push({...frame,stage:{...stage,repeat:false}},300)
  assert.equal(playback.at(400)?.t,1000)
})

test('ZIP resources stay relative to the model and ignore extraneous files',async()=>{
  const bytes=zipSync({
    'pkg/miku/model.pmx':new Uint8Array([1]),'pkg/Textures/BANGS.PNG':new Uint8Array([2]),
    'pkg/readme.txt':new Uint8Array([3]),'__MACOSX/._bad.glb':new Uint8Array([4])
  })
  const zip=new File([bytes.slice().buffer],'model.zip')
  const {files,name}=await localBundle(zip,['glb','pmx'])
  assert.equal(name,'pkg/miku/model.pmx')
  assert.equal(files.size,1)
  assert.equal(files.get(assetPath('pkg/miku/../Textures\\bangs.png'))?.[0],2)
})
