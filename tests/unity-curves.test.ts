import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {zipSync} from 'fflate'
import {readUnityClip} from '../scripts/unity-curves.mjs'

const yaml=String.raw`%YAML 1.1
--- !u!74 &7400000
AnimationClip:
  m_Name: "\u821e"
  m_FloatCurves:
  - serializedVersion: 2
    curve:
      serializedVersion: 2
      m_Curve:
      - serializedVersion: 3
        time: 2
        value: -1
        inSlope: 0
        outSlope: 4
        weightedMode: 0
      - serializedVersion: 3
        time: 2.5
        value: 3
        inSlope: -2
        outSlope: 0
        weightedMode: 0
    attribute: RootT.x
    path:
    classID: 95
  m_PPtrCurves: []
  m_AnimationClipSettings:
    m_StartTime: 2
    m_StopTime: 2.5
`
function fixture(t:TestContext,suffix:string,data:string|Uint8Array) {
  const file=join(tmpdir(),randomUUID()+suffix)
  writeFileSync(file,data,{flag:'wx'})
  t.after(()=>unlinkSync(file))
  return file
}

test('Unity AnimationClip uses seconds from clip start and Hermite slopes, including reversed seeks',t=>{
  const clip=readUnityClip(fixture(t,'.anim',yaml.replaceAll('\n','\r\n')))
  assert.equal(clip.name,'舞')
  assert.equal(clip.duration,.5)
  assert.deepEqual(clip.keys,['RootT.x'])
  assert.equal(clip.sample(.9)['RootT.x'],3)
  assert.equal(clip.sample(.25)['RootT.x'],1.375)
  assert.equal(clip.sample(-1)['RootT.x'],-1)
  assert.throws(()=>clip.sample(NaN))
})

test('Unity package in a ZIP reads only the GUID animation and ignores unrelated files',t=>{
  const tar=Buffer.alloc(512*(3+Math.ceil(yaml.length/512)))
  tar.write('a'.repeat(32)+'/asset')
  tar.write(yaml.length.toString(8).padStart(11,'0'),124)
  tar.write('0',156)
  tar.write(yaml,512)
  const bytes=zipSync({'clip.unitypackage':gzipSync(tar),'helper.cs':Buffer.from('ignored')})
  const clip=readUnityClip(fixture(t,'.zip',bytes))
  assert.equal(clip.sample(.25)['RootT.x'],1.375)
})

test('Unity reader rejects ambiguous archives, weighted curves and invalid keyframes',t=>{
  const zip=zipSync({'one.anim':Buffer.from(yaml),'two.anim':Buffer.from(yaml)})
  assert.throws(()=>readUnityClip(fixture(t,'.zip',zip)),/多个动作/)
  for(const invalid of [yaml.replace('time: 2.5','time: 1'),yaml.replace('value: -1','value: NaN'),
    yaml.replace('weightedMode: 0','weightedMode: 1'),yaml.replace('classID: 95','classID: 4')]) {
    assert.throws(()=>readUnityClip(fixture(t,'.anim',invalid)))
  }
})
