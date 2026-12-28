import { AnimationClip, QuaternionKeyframeTrack } from 'three'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'

const aliases:Record<string,string>={
  hip:'hips',pelvis:'hips',spine1:'chest',spine2:'upperChest',chest2:'upperChest',neck1:'neck',
  lowerback:'spine',upperback:'chest',thorax:'upperChest'
}
for(const side of ['left','right']) {
  for(const [key,bone] of Object.entries({
    collar:'Shoulder',clavicle:'Shoulder',arm:'UpperArm',forearm:'LowerArm',elbow:'LowerArm',wrist:'Hand',
    upleg:'UpperLeg',thigh:'UpperLeg',leg:'LowerLeg',shin:'LowerLeg',knee:'LowerLeg',ankle:'Foot',toebase:'Toes'
  })) aliases[side+key]=side+bone
}

// Transfer local rotations to the normalized VRM skeleton. Ignore BVH offsets
// and root displacement to preserve the avatar's proportions and stage origin.
export function bvhClip(data:ArrayBuffer,vrm:VRM) {
  if(data.byteLength>32*1024*1024) throw Error('BVH 文件不能超过 32 MB')
  const text=new TextDecoder().decode(data)
  const header=/^\s*HIERARCHY\s+ROOT\s+[\s\S]+?\s+MOTION\s+Frames:\s*(\d+)\s+Frame Time:\s*([\d.e+-]+)/i.exec(text)
  const frames=Number(header?.[1]), dt=Number(header?.[2])
  const bones=header?.[0].match(/\bCHANNELS\b/g)?.length??0
  if(!header || !bones || bones>512 || !(dt>0 && dt<=10) || frames<2 || frames*bones>1_500_000)
    throw Error('BVH 层级、帧数或采样间隔无效')
  const loader=new BVHLoader()
  loader.animateBonePositions=false
  let clip:AnimationClip
  try { clip=loader.parse(text).clip }
  catch { throw Error('无法读取 BVH 关键帧') }
  const mapping=new Map(Object.keys(vrm.humanoid.normalizedHumanBones).map(k=>[k.toLowerCase(),k as VRMHumanBoneName]))
  const tracks=new Map<string,QuaternionKeyframeTrack>()
  for(const track of clip.tracks) {
    if(!track.name.endsWith('.quaternion')) continue
    const key=track.name.slice(0,-11).toLowerCase().replace(/^mixamorig/,'').replace(/[^a-z0-9]/g,'')
    const name=mapping.get((aliases[key]??key).toLowerCase())
    if(!name) continue
    const bone=vrm.humanoid.getNormalizedBoneNode(name)
    if(!bone || tracks.has(name)) continue
    const values=track.values.slice()
    if(!values.every(Number.isFinite)) throw Error('BVH 包含无效的旋转数据')
    if(vrm.meta.metaVersion==='0') {
      for(let i=0;i<values.length;i+=2) values[i]*=-1
    }
    tracks.set(name,new QuaternionKeyframeTrack(bone.uuid+'.quaternion',track.times,values))
  }
  if(tracks.size<3) throw Error('BVH 与当前角色匹配的关节不足，请使用标准人形骨骼')
  return new AnimationClip('BVH',clip.duration,[...tracks.values()])
}
