import type { createConcert } from '../scene/concert.ts'
import type { StageSettings } from '../session/session.ts'
import type { Transport } from '../scene/playback.ts'
import { isBackground, sameProfile } from '../scene/render-profile.ts'
import { button, el, input, message, range, toast } from './dom.ts'
import { studioTools } from './studio.ts'
import { renderSettings } from './render-profile.ts'
import { playerTools } from './player.ts'
import { positionControls } from './position.ts'
import { centered } from '../scene/position.ts'

export function setupConcert(concert: ReturnType<typeof createConcert>, enter: ()=>void, leader: ()=>boolean,
  clock:Transport) {
  const studio=studioTools(enter)
  const playerToolsUI=playerTools(concert,clock)
  const renderUI=renderSettings(concert,refresh)
  const toggle=button('show-concert')
  const motion=el<HTMLSelectElement>('motion'), model=el<HTMLSelectElement>('stage-model')
  const backdrop=el<HTMLSelectElement>('background')
  const shots=document.querySelectorAll<HTMLButtonElement>('#portrait-shots button')
  const query=new URLSearchParams(location.search)
  const preference=query.get('model')
  let available={hbs:false,vrm:false}
  let requested:'hbs'|'vrm'|undefined
  const status=el('actor-status'),picker=button('pick-model')
  const actorFile=input('actor-file'),motionFile=input('motion-file')
  let active=false,busy=false,attempted=false,canControl=true,issue=''
  const placement=positionControls(concert,()=>active && !!concert.player && leader() && !busy)

  function updateSize() {
    const percent=Math.round(concert.size*100)
    range('artist-size',percent)
    for (const shot of shots) shot.setAttribute('aria-pressed',String(Number(shot.dataset.size)===percent))
  }
  function refresh() {
    const player=concert.player,hbs=player?.source==='hbs'
    canControl=leader()
    const edit=canControl && !busy
    status.hidden=!active || (!busy && !!player)
    status.classList.toggle('busy',busy)
    status.querySelector('span')!.textContent=busy?'正在载入舞台素材…':issue
    picker.hidden=busy || !!player
    if (player) {
      el('artist-name').textContent=player.name
      el('artist-credit').textContent=hbs ? player.author : [player.author,player.version].filter(Boolean).join(' · ')
    }
    model.value=player?.source??''
    el('model-row').hidden=model.length<2
    el('motion-row').hidden=!motion.length
    button('choose-motion').hidden=!player?.format
    button('rig-picker').hidden=!!player?.format || !!player?.choices.length
    motionFile.accept=player?.format==='vmd'?'.vmd,.zip':'.vrma,.bvh,.zip'
    el('motion-formats').textContent=player?.format==='vmd'?'导入与模型骨骼匹配的 VMD 或 ZIP。':
      player?.format==='vrma'?'支持 VRMA、标准人形 BVH 或 ZIP。':
      player?.choices.length?'使用模型自带的动画片段。':'这个版本只有静态网格。播放 VMD 请打开原始 PMX 模型包，播放 VRMA 请切换到 VRM。'
    el('turn-row').hidden=el('portrait-shots').hidden=!player
    placement.refresh(!!player)
    el('stage').classList.toggle('gallery',active && concert.studio)
    input('artist-size').max='360'
    motion.value=String(concert.motion)
    toggle.classList.toggle('active',active)
    el('motion-label').textContent=!player?'':!concert.duration?'静立展示':
      concert.motion===4 && player.format==='vrma'?'本地动作':motion.selectedOptions[0]?.text??''
    el('show-motion').hidden=el('show-scenery').hidden=el('show-render').hidden=!active || !player
    button('pause').hidden=active && !!player && !concert.duration && concert.studio
    button('pause').disabled=!canControl
    if(active) el('scene-name').textContent=hbs?'初音 V6':player?.name==='初音ミク'?'初音未来':player?.name||'角色舞台'
    range('artist-turn',concert.turn)
    updateSize()
    range('depth',concert.depth)
    button('choose-actor').disabled=button('rig-picker').disabled=busy
    button('choose-motion').disabled=busy || !player?.format
    backdrop.value=concert.background
    model.disabled=motion.disabled=backdrop.disabled=!edit
    for(const shot of shots) shot.disabled=!edit
    input('artist-turn').disabled=input('artist-size').disabled=input('depth').disabled=!edit
    toggle.disabled=!active && !canControl
    renderUI(edit)
    playerToolsUI.refresh(edit)
  }
  async function load(file?:File|'hbs'|'vrm', isMotion=false) {
    if(busy) return
    attempted=busy=true
    issue=''
    refresh()
    try {
      const current=concert.player
      if(isMotion && file instanceof File && current && current.source!=='hbs' && current.format) {
        await current.loadMotion(file)
        if(leader()) concert.motion=current.choices.length-1
      } else {
        if(!file) {
          try {
            const res=await fetch('/__eyecatch/models.json',{mode:'same-origin'})
            if(res.ok && res.headers.get('Content-Type')?.includes('application/json')) {
              const listing=await res.json()
              available={hbs:listing?.hbs===true,vrm:listing?.vrm===true}
            }
          } catch { /* standalone builds use only the file chooser */ }
          if(!available.hbs && !available.vrm) throw Error('请打开本机角色模型或 ZIP 模型包')
          file=available.hbs && (preference!=='vrm'||!available.vrm)?'hbs':'vrm'
        }
        const {loadPerformer}=await import('../scene/performer.ts')
        requested=file instanceof File?undefined:file
        const player=await loadPerformer(file)
        concert.replace(player)
        concert.cel=!!player.cel && new URLSearchParams(location.search).get('look')!=='pbr'
        if(!current) {
          const background=query.get('background')
          concert.background=isBackground(background)?background:player.cel?'gallery':'stage'
        }
        concert.size=concert.cel && player.source==='hbs'?2.6:1
        concert.turn=0
        concert.motion=player.source==='vrm'?3:0
        concert.rate=1
        concert.repeat=true
        model.replaceChildren()
        if(available.hbs) model.add(new Option('初音 V6 · 静态','hbs'))
        if(available.vrm) model.add(new Option('茶味式 · VRM','vrm'))
        if(player.source==='file') model.add(new Option(player.name,'file'))
        if(player.source!=='file' && leader()) {
          const url=new URL(location.href)
          url.searchParams.set('model',player.source)
          history.replaceState(null,'',url)
        }
        if(player.source==='file' && !clock.paused() && leader()) clock.toggle()
      }
      motion.replaceChildren(...concert.player!.choices.map((label,index)=>new Option(label,String(index))))
      if(active && leader()) clock.seek(0)
      if(isMotion && active) studio.show(1)
      else studio.show()
    } catch(e) {
      issue=message(e)
      if(concert.player) toast(issue)
    } finally {busy=false;refresh()}
  }
  model.onchange=()=>{ if(model.value==='hbs'||model.value==='vrm') void load(model.value) }
  backdrop.onchange=()=>{
    if(!isBackground(backdrop.value)) return
    concert.background=backdrop.value
    const url=new URL(location.href)
    url.searchParams.set('background',concert.background)
    history.replaceState(null,'',url)
    refresh()
  }
  for(const shot of shots) shot.onclick=()=>{concert.size=Number(shot.dataset.size)/100;updateSize()}
  picker.onclick=button('choose-actor').onclick=button('rig-picker').onclick=()=>actorFile.click()
  button('choose-motion').onclick=()=>motionFile.click()
  for(const field of [actorFile,motionFile]) field.onchange=()=>{
    const file=field.files?.[0]
    field.value=''
    if(file) void load(file,field===motionFile)
  }
  motion.onchange=()=>{concert.motion=Number(motion.value);clock.seek(0);refresh()}
  input('artist-size').oninput=()=>{concert.size=input('artist-size').valueAsNumber/100;updateSize()}
  input('depth').oninput=()=>{concert.depth=input('depth').valueAsNumber;range('depth',concert.depth)}
  input('artist-turn').oninput=()=>{concert.turn=input('artist-turn').valueAsNumber;range('artist-turn',concert.turn)}
  return {
    tick:playerToolsUI.tick,
    select(visible:boolean) {
      active=visible
      studio.select(active)
      if(active && !attempted) void load()
      else refresh()
    },
    reset() {
      placement.reset()
      concert.motion=concert.player?.source==='vrm'?3:0
      concert.depth=12;concert.size=concert.cel?2.6:1;concert.turn=0;concert.rate=1;concert.repeat=true
    },
    sync(settings?:StageSettings) {
      if(canControl!==leader()) refresh()
      if(!active || canControl || !settings || busy) return
      if(settings.model && available[settings.model] && settings.model!==requested) {
        void load(settings.model)
        return
      }
      const index=settings.motion<motion.length?settings.motion:0
      const {turn=0,rate=1,repeat=true,size,depth,profile,position=centered,background=concert.background}=settings
      const lookChanged=profile ? !sameProfile(profile,concert.profile) :
        settings.cel!==undefined && settings.cel!==concert.cel
      if(concert.motion!==index || concert.depth!==depth || concert.size!==size || concert.turn!==turn ||
        position.x!==concert.position.x || position.y!==concert.position.y ||
        concert.background!==background || concert.rate!==rate || concert.repeat!==repeat || lookChanged) {
        Object.assign(concert,{motion:index,turn,depth,size,position,rate,repeat,background})
        if(lookChanged && profile) concert.profile={...profile}
        else if(lookChanged && settings.cel!==undefined) concert.cel=settings.cel
        refresh()
      }
    }
  }
}
