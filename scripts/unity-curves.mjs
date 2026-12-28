import {readFileSync,statSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {unzipSync} from 'fflate'

const limit=160*1024*1024
const clipHeader=/^AnimationClip:\r?$/m

// Inspect Unity's GUID/asset records in memory. Never extract a pathname,
// resolve project dependencies, load a script or evaluate YAML tags.
function packageClip(bytes) {
  const tar=gunzipSync(bytes,{maxOutputLength:limit})
  let clip
  for(let p=0;p+512<=tar.length && tar[p];) {
    const field=(offset,n)=>tar.toString('ascii',p+offset,p+offset+n).split('\0')[0].trim()
    const name=field(0,100),size=field(124,12),kind=field(156,1)
    if(!/^[0-7]+$/.test(size)) throw Error('Unity 包的 TAR 长度无效')
    const length=parseInt(size,8)
    p+=512
    if(length>tar.length-p) throw Error('Unity 包的数据不完整')
    if((!kind || kind==='0') && /^(?:\.\/)?[0-9a-f]{32}\/asset$/i.test(name)) {
      const entry=tar.subarray(p,p+length)
      if(clipHeader.test(entry.toString('utf8',0,512))) {
        if(clip) throw Error('Unity 包包含多个动作，请单独选择一个 .anim')
        clip=entry
      }
    }
    p+=Math.ceil(length/512)*512
  }
  if(!clip) throw Error('Unity 包中未找到文本格式的 AnimationClip')
  return clip
}

function readAsset(path) {
  const stat=statSync(path)
  if(!stat.isFile() || stat.size>limit) throw Error('请选择不超过 160 MB 的动作文件')
  let data=readFileSync(path)
  if(/\.zip$/i.test(path)) {
    let member
    const files=unzipSync(data,{filter(entry){
      if(!/\.(?:anim|unitypackage)$/i.test(entry.name) || /(^|\/)__MACOSX\//i.test(entry.name)) return false
      if(member) throw Error('ZIP 中有多个动作，请单独选择一个文件')
      if(entry.originalSize>limit) throw Error('ZIP 中的动作文件过大')
      member=entry.name
      return true
    }})
    if(!member) throw Error('ZIP 中没有 .unitypackage 或 .anim')
    path=member
    data=Buffer.from(files[member].buffer,files[member].byteOffset,files[member].length)
  }
  if(/\.unitypackage$/i.test(path)) return packageClip(data)
  if(/\.anim$/i.test(path)) return data
  throw Error('仅支持 .zip、.unitypackage 或 .anim')
}

function scalar(s) {
  const value=Number(s)
  if(!s?.trim() || !Number.isFinite(value)) throw Error('Unity 动作中有无效数字')
  return value
}

function readCurve(body) {
  if(/^        weightedMode: (?!0$)/m.test(body)) throw Error('暂不支持 Unity 加权切线')
  const count=body.match(/^      - serializedVersion:/gm)?.length??0
  if(!count || count>1_000_000) throw Error('Unity 关键帧数量异常')
  const data=new Float64Array(count*4)
  let pos=0
  for(const [,time,value,inSlope,outSlope] of body.matchAll(/^        time: (.+)\n        value: (.+)\n        inSlope: (.+)\n        outSlope: (.+)$/gm)) {
    const t=scalar(time)
    if(pos>0 && t<=data[pos-4]) throw Error('Unity 关键帧时间必须递增')
    data[pos++]=t
    data[pos++]=scalar(value)
    data[pos++]=scalar(inSlope)
    data[pos++]=scalar(outSlope)
  }
  if(!pos || pos!==data.length) throw Error('Unity 关键帧不完整')
  return data
}

// Keyframe times vary independently per muscle. Unity tangents are slopes
// per second, so the Hermite basis scales each slope by the segment length.
function evaluate(data,t) {
  let lo=0,hi=data.length-4
  if(t<=data[lo]) return data[lo+1]
  if(t>=data[hi]) return data[hi+1]
  while(hi-lo>4) {
    const mid=Math.floor((lo+hi)/8)*4
    if(t<data[mid]) hi=mid
    else lo=mid
  }
  const dt=data[hi]-data[lo],u=(t-data[lo])/dt,v=1-u
  return v*v*((1+2*u)*data[lo+1]+dt*u*data[lo+3])+
    u*u*((1+2*v)*data[hi+1]-dt*v*data[hi+2])
}

/** Reads scalar Humanoid AnimationClip curves. Times are seconds from clip start. */
export function readUnityClip(path) {
  const text=readAsset(path).toString('utf8').replaceAll('\r\n','\n')
  if(!clipHeader.test(text) || /^  m_Compressed: 1$/m.test(text))
    throw Error('需要未压缩的 Unity 文本 AnimationClip')
  const rawName=text.match(/^  m_Name: (.+)$/m)?.[1]??'Unity'
  const name=rawName.startsWith('"')?JSON.parse(rawName):rawName
  const start=scalar(text.match(/^    m_StartTime: (.+)$/m)?.[1]??'0')
  const duration=scalar(text.match(/^    m_StopTime: (.+)$/m)?.[1])-start
  if(!(duration>0 && duration<=3600)) throw Error('Unity 动作时长异常')
  const from=text.indexOf('\n  m_FloatCurves:\n')
  const to=text.indexOf('\n  m_',from+2)
  if(from<0 || to<0) throw Error('未找到 Unity 人形动作曲线')
  const curves=new Map()
  for(const body of text.slice(from,to).split('\n  - serializedVersion: ').slice(1)) {
    if(!/^    classID: 95$/m.test(body)) continue
    const attribute=body.match(/^    attribute: (.+)$/m)?.[1]
    if(!attribute || attribute.length>160 || curves.has(attribute) || curves.size>=512)
      throw Error('Unity 曲线属性无效或重复')
    curves.set(attribute,readCurve(body))
  }
  if(!curves.size) throw Error('未找到 Unity Animator 人形轨道')
  return {name,duration,keys:[...curves.keys()],sample(seconds) {
    if(!Number.isFinite(seconds)) throw Error('采样时间无效')
    const t=start+Math.max(0,Math.min(seconds,duration))
    const result=Object.create(null)
    for(const [key,data] of curves) result[key]=evaluate(data,t)
    return result
  }}
}
