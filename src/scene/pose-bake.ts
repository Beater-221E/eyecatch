import {Quaternion,type Bone,type Object3D} from 'three'
import {detectChains,secondaryMotion,type Dynamics,type PhysicsMode} from './secondary-motion.ts'
import {type PoseCache,type Track} from './pose-cache.ts'

type Options={
  bones:Object3D[]
  morphs:number[]
  duration:number
  table?:ReturnType<typeof detectChains>
  solver?:{links:number[],step:(time:number,dt:number)=>Quaternion[]}
  closesLoop?:()=>boolean
  sample:(seconds:number)=>void
  parameters:Dynamics
  progress:(percent:number)=>void
  // Offline tests and exporters can sample synchronously without a UI.
  cooperative?:boolean
}

// Append only channels that actually change. Most VMD files contain many
// unmoving joints. This also avoids solving IK/grants again at playback.
export async function bakePose({bones,morphs,duration,table,solver,closesLoop,sample,parameters,progress,cooperative=true}:Options) {
  const steps=Math.ceil(duration*(duration>120?30:60)),dt=duration/steps
  if(!(duration>0) || steps>54000 || !Number.isFinite(steps)) throw Error('此动作不适合预烘焙')
  const count=bones.length,channels=count*7+morphs.length
  const start=new Float32Array(channels),frame=new Float32Array(channels)
  const tracks:(Float32Array|undefined)[]=[]
  const rotations:Track[]=[],positions:Track[]=[],faces:Track[]=[]
  const physics=solver??(table?secondaryMotion(bones as Bone[],table,parameters):undefined)
  const influenced=new Set(physics?.links??bones.map((_,i)=>i))
  let allocated=0
  function append(n:number,i:number,key:number,offset:number,width:number,list:Track[]) {
    let values=tracks[key]
    if(!values) {
      let differs=false
      for(let k=offset;k<offset+width;k++) if(Math.abs(start[k]-frame[k])>1e-6) {differs=true;break}
      if(!differs) return
      allocated+=(steps+1)*width*4
      if(allocated>96*1024*1024) throw Error('此动作需要超过 96 MB 的缓存，已保留原动作')
      values=tracks[key]=new Float32Array((steps+1)*width)
      list.push({index:i,values})
      for(let j=0;j<n;j++) for(let k=0;k<width;k++) values[j*width+k]=start[offset+k]
    }
    for(let k=0;k<width;k++) values[n*width+k]=frame[offset+k]
  }
  let lastYield=performance.now(),lastProgress=-1
  let closes=true
  const original=new Float32Array(count*7)
  for(let n=0;n<=steps;n++) {
    const t=n===steps?duration:n*dt
    sample(t)
    if(n===0) {
      bones.forEach((bone,i)=>{bone.position.toArray(original,i*7);bone.quaternion.toArray(original,i*7+3)})
      for(let j=0;j<(solver?Math.round(.6/dt):18) && physics;j++) physics.step(0,dt)
    } else if(n===steps) {
      // Only close an actual loop. Preserve deliberate end poses on one-shots.
      for(let i=0;i<count;i++) {
        const b=bones[i],k=i*7,q=b.quaternion
        const dot=q.x*original[k+3]+q.y*original[k+4]+q.z*original[k+5]+q.w*original[k+6]
        if(Math.abs(dot)<.99995 || Math.abs(original[k]-b.position.x)+Math.abs(original[k+1]-b.position.y)+
          Math.abs(original[k+2]-b.position.z)>.001) {closes=false;break}
      }
    }
    const result=physics?.step(t,dt)
    for(let i=0;i<count;i++) {
      const b=bones[i],offset=7*i
      b.position.toArray(frame,offset)
      const q=result && influenced.has(i)?result[i]:b.quaternion
      q.toArray(frame,offset+3)
      if(n) {
        append(n,i,i,offset,3,positions)
        append(n,i,count+i,offset+3,4,rotations)
      }
    }
    frame.set(morphs,count*7)
    if(!n) start.set(frame)
    else for(let i=0;i<morphs.length;i++) append(n,i,2*count+i,count*7+i,1,faces)
    if(cooperative && (n%8===0) && performance.now()-lastYield>13) {
      const percent=Math.floor(100*n/steps)
      if(percent!==lastProgress) {lastProgress=percent;progress(percent)}
      await new Promise<void>(resolve=>setTimeout(resolve,0))
      lastYield=performance.now()
    }
  }
  if(closesLoop?closesLoop():closes) {
    const window=Math.min(Math.floor(steps*.2),Math.round(.32/dt))
    const q=new Quaternion(),first=new Quaternion()
    for(const track of rotations) if(influenced.has(track.index)) {
      first.fromArray(track.values).normalize()
      for(let n=steps-window;n<steps;n++) {
        const w=1-(steps-n)/window
        q.fromArray(track.values,n*4).slerp(first,w*w*(3-2*w)).toArray(track.values,n*4)
      }
      track.values.copyWithin(steps*4,0,4)
    }
  }
  return {version:1 as const,steps,duration,start,rotations,positions,morphs:faces,parameters,generated:Date.now()}
}

export function posePlayer(data:PoseCache,bones:Object3D[],morphs:number[]) {
  const {start,steps,duration}=data
  let initialized=false
  const other=new Quaternion()
  return (t:number,mode:PhysicsMode)=>{
    if(!initialized) {
      for(let i=0;i<bones.length;i++) {
        bones[i].position.fromArray(start,i*7)
        bones[i].quaternion.fromArray(start,i*7+3)
      }
      for(let i=0;i<morphs.length;i++) morphs[i]=start[bones.length*7+i]
      initialized=true
    }
    const time=Math.min(steps,Math.max(0,t*steps/duration))
    const a=mode==='eco'?Math.round(time):Math.floor(time)
    const b=Math.min(a+1,steps),u=mode==='eco'?0:time-a
    for(const {index,values:v} of data.positions) {
      const j=a*3,k=b*3
      bones[index].position.set(v[j]+(v[k]-v[j])*u,v[j+1]+(v[k+1]-v[j+1])*u,v[j+2]+(v[k+2]-v[j+2])*u)
    }
    for(const {index,values:v} of data.rotations) {
      const q=bones[index].quaternion.fromArray(v,4*a)
      if(u<1e-6) continue
      other.fromArray(v,4*b)
      if(mode==='quality') q.slerp(other,u)
      else {
        const f=q.dot(other)<0?-u:u
        q.set(q.x*(1-u)+other.x*f,q.y*(1-u)+other.y*f,q.z*(1-u)+other.z*f,q.w*(1-u)+other.w*f).normalize()
      }
    }
    for(const {index,values:v} of data.morphs) morphs[index]=v[a]+(v[b]-v[a])*u
  }
}
