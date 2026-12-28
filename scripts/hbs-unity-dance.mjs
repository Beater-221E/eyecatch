// Offline conversion for the supplied Humanoid clip and the HBS V6 standard face.
// Only the owner's local files are used. The desktop app never loads Unity code.
import {readFileSync,writeFileSync,copyFileSync,mkdirSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {unzipSync} from 'fflate'
import {Parser} from 'mmd-parser'
import {Vector3,Quaternion,Euler,Matrix4,MathUtils} from 'three'
import {readUnityClip} from './unity-curves.mjs'

const {clamp,smootherstep}=MathUtils
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z)
const rot=(x=0,y=0,z=0)=>new Quaternion().setFromEuler(new Euler(x,y,z,'YXZ'))
const inv=q=>q.clone().invert()
const mul=(q,...args)=>args.reduce((q,b)=>q.multiply(b),q.clone())
const world=(p,q)=>p.clone().applyQuaternion(q)
const rel=(a,b)=>inv(a).multiply(b)
const front=v(0,0,1)
// The exported foot axes are down, back, right. Reflect X for the PMX.
const footBasis=inv(new Quaternion(-.5,-.5,.5,.5))
const sides=[['Left','左',1],['Right','右',-1]]

export function hbsBones(path) {
  const name='HBS Hatsune Miku V6.pmx'
  const bytes=unzipSync(readFileSync(path),{filter:e=>e.name===name && e.originalSize<32*1024*1024})[name]
  if(!bytes) throw Error('请选择 HBS V6 的原始 MMD ZIP')
  const pmx=new Parser().parsePmx(bytes.buffer,true)
  if(pmx.metadata.vertexCount!==124315) throw Error('不匹配的 HBS V6 骨架')
  return Object.fromEntries(pmx.bones.map(b=>[b.name,v(...b.position)]))
}

export function retarget(clip,bones) {
  const offset=(a,b)=>bones[b].clone().sub(bones[a])
  const pelvis=bones.左足.clone().lerp(bones.右足,.5)
  const waist=bones.下半身
  const frames=Math.round(clip.duration*30)
  if(frames<60 || frames>18000) throw Error('请选择 2 秒至 10 分钟的单段动作')
  const first=clip.sample(0)
  const cfg=sides.map(([side,jp,s])=>{
    const thigh=offset(jp+'足',jp+'ひざ'),shin=offset(jp+'ひざ',jp+'足首')
    const upper=offset(jp+'腕',jp+'ひじ'),lower=offset(jp+'ひじ',jp+'手首')
    const bind=p=>new Quaternion().setFromUnitVectors(p.clone().normalize(),v(s))
    return {side,jp,s,thigh,shin,upper,lower,armRest:bind(upper),wristRest:bind(lower),
      fingersRest:bind(offset(jp+'手首',jp+'中指１')),hip:bones[jp+'足'].clone().sub(pelvis)}
  })
  // The source root is the capture volume's body centre. Remove its absolute
  // stage offset, keeping dance travel and airborne phases in model units.
  const scale=9.65
  function pose(i) {
    const t=i/30,a=clip.sample(t)
    // Unity faces +Z with left at -X. In the converted PMX left is +X.
    const position=k=>v(-a[k+'T.x'],a[k+'T.y'],a[k+'T.z'])
    const rotation=k=>new Quaternion(a[k+'Q.x'],-a[k+'Q.y'],-a[k+'Q.z'],a[k+'Q.w']).normalize()
    const root=rotation('Root'),p=position('Root')
    const Q={}
    const bend=a['Spine Front-Back']+a['Chest Front-Back']
    const tilt=a['Spine Left-Right']+a['Chest Left-Right']
    const twist=a['Spine Twist Left-Right']+a['Chest Twist Left-Right']
    const chestLocal=rot(.55*bend+.015,.37*twist,.51*tilt)
    const chest=mul(root,chestLocal)
    // A Unity body orientation includes the upper body's lean. Applying all
    // of that rotation to the pelvis would twist the skirt into the legs.
    const body=new Euler().setFromQuaternion(root,'YXZ')
    const hipRot=rot(.38*body.x-.10*bend-.045,body.y-.52*twist,.32*body.z-.20*tilt)
    Q.下半身=hipRot
    Q.上半身=mul(root,rot().slerp(chestLocal,.35))
    Q.上半身1=rot().slerp(chestLocal,.30)
    Q.上半身2=rot().slerp(chestLocal,.35)
    for(const [name,bone] of [['Neck','首'],['Head','頭']]) {
      Q[bone]=rot(-.48*a[name+' Nod Down-Up'],-.80*a[name+' Turn Left-Right'],-.51*a[name+' Tilt Left-Right'])
    }
    const head=mul(chest,Q.首,Q.頭)
    const headYaw=new Euler().setFromQuaternion(head,'YXZ').y
    const upright=rel(head,rot(0,headYaw))
    const hips=v((p.x+first['RootT.x'])*scale,pelvis.y+(p.y-.98)*scale,(p.z-first['RootT.z'])*scale+pelvis.z-4)
    const legs=[]
    for(const {side,jp,s,hip,thigh,shin,upper,lower,armRest,wristRest,fingersRest} of cfg) {
      // Recover wrist and elbow orientation from the captured hand frame,
      // undoing wrist bend, forearm twist and elbow flexion in reverse order.
      const hand=mul(root,rotation(side+'Hand'),rot(0,0,s>0?Math.PI:0))
      const fore=mul(hand,rot(0,-s*a[side+' Hand In-Out']*.61,-s*a[side+' Hand Down-Up']*1.25))
      const elbow=mul(fore,rot(a[side+' Forearm Twist In-Out']*1.9))
      const arm=mul(elbow,rot(0,s*clamp(1.3*(1-a[side+' Forearm Stretch']),0,2.61)))
      const shoulder=rot(0,s*.19*a[side+' Shoulder Front-Back'],s*.33*a[side+' Shoulder Down-Up'])
      Q[jp+'肩']=shoulder
      // Match hand anchors while keeping both upper and lower bone lengths.
      const predicted=world(v(s*upper.length()),arm).add(world(v(s*lower.length()),fore))
      const anchor=world(v(.15*s,.405,0),chest)
      const desired=world(position(side+'Hand'),root).sub(anchor)
      const correction=new Quaternion().setFromUnitVectors(predicted.normalize(),desired.normalize())
      const adjust=rot().slerp(correction,Math.min(.65,.32/Math.max(.01,rot().angleTo(correction))))
      const u=mul(adjust,arm,armRest),l=mul(adjust,fore,wristRest)
      Q[jp+'腕']=rel(mul(chest,shoulder),u)
      Q[jp+'ひじ']=rel(u,l)
      Q[jp+'手首']=rel(l,mul(adjust,hand,fingersRest))
      for(const [finger,code] of [['Index','人'],['Middle','中'],['Ring','薬'],['Little','小'],['Thumb','親']]) {
        const prefix=side+'Hand.'+finger+'.',thumb=code==='親'
        for(let k=1;k<=3;k++) {
          const stretch=a[prefix+k+' Stretched']
          const curl=clamp((.86-stretch)*(thumb?.31:.69),-.08,1.38)
          const spread=k===1?clamp(a[prefix+'Spread']*.09,-.15,.15):0
          Q[jp+code+'指'+'０１２３'[thumb?k-1:k]]=rot(0,-s*spread,-s*curl)
        }
      }
      // The PMX has no rigid-body solver in the wallpaper. Keep long tails
      // hanging relative to gravity as the head nods and turns.
      Q[jp+'Tail01']=rot().slerp(upright,.45)
      Q[jp+'Tail03']=rot().slerp(upright,.32)
      const foot=side+'Foot'
      const sole=world(position(foot),root)
      const orient=mul(root,rotation(foot),footBasis)
      const ankle=hips.clone().addScaledVector(sole,scale)
      ankle.y=bones[jp+'足首'].y+Math.max(0,(p.y+sole.y-.014)*scale)
      ankle.addScaledVector(world(front,orient),-.35)
      const legOrigin=world(hip,hipRot)
      const max=thigh.length()+shin.length()-.015
      const dx=ankle.x-hips.x-legOrigin.x,dz=ankle.z-hips.z-legOrigin.z
      const reach=ankle.y+Math.sqrt(Math.max(0,max*max-dx*dx-dz*dz))-legOrigin.y
      legs.push({jp,s,thigh,shin,orient,ankle,legOrigin,reach})
    }
    // Lower one shared pelvis only as far as needed to make both feet reach.
    hips.y=Math.min(hips.y,...legs.map(leg=>leg.reach))
    const shift=hips.clone().add(world(waist.clone().sub(pelvis),hipRot)).sub(waist)
    Q.センター=rot()
    let frontLift=0,backLift=0
    for(const {jp,s,thigh,shin,orient,ankle,legOrigin} of legs) {
      const d=ankle.clone().sub(hips).sub(legOrigin)
      const b=thigh.length(),c=shin.length(),r=clamp(d.length(),Math.abs(b-c)+.001,b+c-.001)
      const y=d.normalize().negate()
      const forward=world(front,hipRot).lerp(world(front,orient),.22)
      const x=v().crossVectors(y,forward).normalize()
      const basis=new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,y,v().crossVectors(x,y)))
      const alpha=Math.acos(clamp((b*b+r*r-c*c)/(2*b*r),-1,1))
      const beta=Math.acos(clamp((c*c+r*r-b*b)/(2*c*r),-1,1))
      const upper=mul(basis,rot(-alpha+Math.atan2(thigh.z,-thigh.y)))
      const lower=mul(basis,rot(beta+Math.atan2(shin.z,-shin.y)))
      Q[jp+'足']=rel(hipRot,upper)
      Q[jp+'ひざ']=rel(upper,lower)
      Q[jp+'足首']=rel(lower,orient)
      const raise=world(v(0,-1),Q[jp+'足'])
      const lift=clamp(Math.atan2(raise.z,Math.max(.18,-raise.y)),-.7,1.24)
      const spread=clamp(Math.atan2(s*raise.x,Math.max(.2,-raise.y)),0,1.16)
      frontLift=Math.max(frontLift,lift)
      backLift=Math.max(backLift,-lift)
      for(const k of [1,2,3,4]) {
        const idx=s===1?k:10-k
        const angle=(k<3?Math.max(0,lift):Math.min(0,lift))*(k===1||k===4?.92:.50)
        Q['スカート_0_'+idx]=rot(-angle,0,s*spread*(k===2||k===3?.9:.6))
      }
    }
    Q['スカート_0_0']=rot(-.76*frontLift)
    Q['スカート_0_5']=rot(.7*backLift)
    return {shift,Q}
  }
  const start=pose(0)
  const poses=Array.from({length:frames+1},(_,i)=>{
    const z=pose(i)
    // Blend during the final held pose. Land exactly on frame 0 at the seam.
    const u=smootherstep(i,frames-36,frames)
    if(u) {
      z.shift.lerp(start.shift,u)
      for(const k in z.Q) z.Q[k].slerp(start.Q[k],u)
    }
    return z
  })
  // A symmetric filter removes single-frame capture spikes without delaying
  // the dance. Average rotations on the same quaternion hemisphere.
  return poses.map(({Q,shift},i)=>{
    const smoothed={}
    for(const [name,q] of Object.entries(Q)) {
      const weights=/指|ひじ|手首|腕/.test(name)?[1,4,6,4,1]:[1,3,1]
      const sum=new Quaternion(0,0,0,0)
      for(let j=0;j<weights.length;j++) {
        const sample=poses[(i+j-(weights.length>>1)+frames)%frames].Q[name]
        const w=q.dot(sample)<0?-weights[j]:weights[j]
        sum.set(sum.x+w*sample.x,sum.y+w*sample.y,sum.z+w*sample.z,sum.w+w*sample.w)
      }
      smoothed[name]=sum.normalize()
    }
    return {Q:smoothed,shift}
  })
}

// Encode only the bone characters used here. Node ships a Shift-JIS decoder.
function sjisNames(names) {
  const decoder=new TextDecoder('shift_jis'),symbols=new Map()
  for(let i=32;i<127;i++) symbols.set(String.fromCharCode(i),[i])
  for(let hi=0x81;hi<=0xef;hi++) if(hi<=0x9f || hi>=0xe0)
    for(let lo=0x40;lo<=0xfc;lo++) {
      const pair=[hi,lo],s=decoder.decode(Uint8Array.from(pair))
      if(s.length===1 && !symbols.has(s)) symbols.set(s,pair)
    }
  return names.map(name=>{
    const bytes=Buffer.from([...name].flatMap(c=>symbols.get(c)??[]))
    if(bytes.length>15 || decoder.decode(bytes)!==name) throw Error('骨名无法写入 VMD '+name)
    return bytes
  })
}
export function vmd(poses) {
  const keys=Object.keys(poses[0].Q),encoded=sjisNames(keys)
  const count=keys.length*poses.length
  // No cameras, lights, audio or morphs. Include the standard IK disable frame
  // for readers that support VMD's optional model-display section.
  const ik=sjisNames(['左足ＩＫ','右足ＩＫ','左つま先ＩＫ','右つま先ＩＫ'])
  const buf=Buffer.alloc(54+111*count+20+9+21*ik.length)
  buf.write('Vocaloid Motion Data 0002');buf.write('EyeCatch FK',30)
  buf.writeUInt32LE(count,50)
  let p=54
  for(const [idx,key] of keys.entries()) {
    let last
    for(const [i,pose] of poses.entries()) {
      const q=pose.Q[key].clone().normalize()
      if(last && q.dot(last)<0) q.set(-q.x,-q.y,-q.z,-q.w)
      const {x,y,z}=key==='センター'?pose.shift:v()
      const fields=[x,y,-z,-q.x,-q.y,q.z,q.w]
      if(!fields.every(Number.isFinite)) throw Error('动作数据无效 '+i+' '+key)
      encoded[idx].copy(buf,p)
      buf.writeUInt32LE(i,p+15)
      fields.forEach((n,j)=>buf.writeFloatLE(n,p+19+j*4))
      for(let j=0;j<64;j++) buf[p+47+j]=(j%16+Math.floor(j/16))%16<8?20:107
      p+=111
      last=q
    }
  }
  buf.writeUInt32LE(1,p+16)
  buf[p+24]=1
  buf.writeUInt32LE(ik.length,p+25)
  ik.forEach((name,j)=>name.copy(buf,p+29+j*21))
  return buf
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [, ,source,model]=process.argv
  if(!source || !model) throw Error('node scripts/hbs-unity-dance.mjs <Unity dance ZIP> <HBS V6 MMD ZIP>')
  const clip=readUnityClip(source)
  const bones=hbsBones(model),poses=retarget(clip,bones)
  const data=vmd(poses)
  mkdirSync('.local',{recursive:true})
  const dest=resolve('.local/hbs-v6.zip')
  if(!existsSync(dest)) copyFileSync(model,dest)
  writeFileSync('.local/bibideba.vmd',data)
  console.log(clip.name,clip.duration,poses.length+' frames',Object.keys(poses[0].Q).length+' bones',data.length+' bytes')
}
