import type {Page} from '@playwright/test'

// Exercise the real camera worker and filtering with known landmark rays.
export async function headMotion(page:Page) {
  await page.context().grantPermissions(['camera'])
  await page.route('**/vision/vision_bundle.mjs',route=>route.fulfill({contentType:'text/javascript',body:`
    const bus=new BroadcastChannel('orbit-test')
    let pose=0,count=0
    bus.onmessage=e=>{if(pose!==e.data){pose=e.data;count=0}}
    export const FilesetResolver={forVisionTasks:()=>({})}
    export const FaceLandmarker={createFromOptions:()=>({detectForVideo(){
      if(++count%14===0) bus.postMessage(pose)
      const face=[],u=.5-pose*.135
      for(const [i,j,y] of [[127,356,.47],[234,454,.5],[93,323,.53]]) {
        face[i]={x:u-.1,y:y+pose*.048,z:0}
        face[j]={x:u+.1,y:y+pose*.048,z:0}
      }
      return {faceLandmarks:[face]}
    }})}
  `}))
  const pose=(n:number)=>page.evaluate(n=>new Promise<void>(resolve=>{
    const bus=new BroadcastChannel('orbit-test')
    bus.onmessage=e=>{
      if(e.data===n){bus.close();resolve()}
      else bus.postMessage(n)
    }
    bus.postMessage(n)
  }),n)
  return pose
}
