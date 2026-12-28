import { BackSide, BufferGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial,
  ShaderMaterial, SkinnedMesh, type Material, type Group } from 'three'

import { fringeDepth } from './fringe-shadow.ts'
import type { RenderProfile } from './render-profile.ts'

// Posed HBS V6, object space in metres. Keep illumination in the same frame as
// the baked occlusion. The sight line is computed per eye, never per screen.
// The rig uses MMD units in its bind pose. Keep face masks attached to those
// vertices and deform only the rendered surface, its normals and the contour.
const skinning = `
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>`
const deform = `
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>`
const vertex = `
  ${skinning}
  attribute vec2 _hbs_light;
  varying vec2 tex, visibility;
  varying vec3 pos, nrm, sight;
  void main(){
    tex=uv;
    visibility=_hbs_light;
    ${deform}
    pos=position;
    #ifdef USE_SKINNING
      pos*=.08;
    #endif
    nrm=objectNormal;
    vec4 world=modelMatrix*vec4(transformed,1.);
    sight=(cameraPosition-world.xyz)*mat3(modelMatrix);
    gl_Position=projectionMatrix*viewMatrix*world;
  }`

const fragment = `
  varying vec2 tex, visibility;
  varying vec3 pos, nrm, sight;
  uniform sampler2D pigment;
  uniform sampler2D surface;
  uniform sampler2D fiberMap;
  uniform float cutoff;
  uniform float hair,face,eyes,rimPower,exposure,warmth;
  #if defined(FACE) || defined(SCLERA)
    uniform sampler2D bangs;
    float fringe(vec3 p) {
      vec2 uv=(p.xy+vec2(.26,-.52)*(p.z-.095)+vec2(.12,-1.35))/.24;
      float blocked=0.;
      // A soft edge near the roots and a slightly wider falloff at the tips.
      vec2 d=vec2(.0034,0.);
      for(int i=0;i<12;i++){
        float blocker=texture2D(bangs,uv+d*sqrt(float(i)+.5)).r*.17;
        blocked+=smoothstep(.0008,.0032,blocker-p.z);
        d=mat2(-.73737,.67549,-.67549,-.73737)*d;
      }
      return blocked/12.*smoothstep(.045,.08,p.z);
    }
  #endif
  float sq(float x) { return x*x; }
  float spot(vec2 p) { return exp(-dot(p,p)); }
  float band(float d,float width,float feather) {
    float edge=max(fwidth(d)*.56,feather);
    return 1.-smoothstep(width-edge,width+edge,abs(d));
  }
  void main() {
    vec4 pixel=texture2D(pigment,tex);
    if(pixel.a<cutoff) discard;
    // Work in display tones so the ramp stops match the artist's colours.
    vec3 base=sRGBTransferOETF(pixel).rgb;
    vec3 n=normalize(nrm), v=normalize(sight);
    vec3 l=normalize(vec3(-.38,.69,.74));
    float nv=max(0.,dot(n,v));
    float nl=dot(n,l);
    float key=smoothstep(-.14,.12,nl)*smoothstep(.09,.88,visibility.y);
    float sky=smoothstep(.04,.97,visibility.x);
    float edge=sq(1.-nv);
    float rim=smoothstep(.24,.77,edge)*smoothstep(-.22,.36,n.y+.74*abs(n.x));
    vec3 tint=mix(vec3(1.,.87,.77),vec3(.68,.84,1.),smoothstep(-.06,.10,pos.x));
    vec3 c;

    #if defined(SKIN) || defined(FACE)
      // Use the painted albedo to retain the nose, lip tint and arm markings.
      float skin=smoothstep(.07,.40,base.g)*smoothstep(.4,.78,base.r);
      vec3 peach=base*vec3(1.018,1.035,1.090)+vec3(.018,.027,.034);
      #ifdef FACE
        // A planar cheek ramp avoids deep polygonal nose shadows on anime faces.
        float temple=smoothstep(.030,.084,abs(pos.x+.007));
        float brow=smoothstep(1.437,1.49,pos.y);
        float blocked=fringe(pos);
        float shadow=.26*(1.-sky)+.14*(1.-key)+.28*temple+.12*brow+.68*blocked;
        peach=mix(peach,vec3(1.,.963,.969),.45);
        peach-=face*shadow*vec3(.105,.213,.179);
        peach+=vec3(.016,.018,.015)*(1.-brow)*(1.-temple);
        vec2 eyePos=vec2(abs(pos.x)-.035,pos.y-1.465);
        peach-=vec3(.053,.145,.123)*spot(eyePos/vec2(.029,.010))*face;
        float cheek=spot((vec2(abs(pos.x),pos.y)-vec2(.047,1.436))/vec2(.024,.011));
        peach=mix(peach,vec3(.99,.54,.62),cheek*.225);
        peach+=vec3(.020,.051,.050)*spot(vec2((abs(pos.x)-.047)/.006,(pos.y-1.435)/.0013));
        // Follow the model's lip seam and nose, which disappear under flat
        // illumination. Distances are measured on the face, not on the screen.
        float nose=spot(vec2((pos.x-.0013)/.0036,(pos.y-1.427)/.0056));
        peach-=nose*vec3(.044,.122,.117)*(.6+.4*face);
        peach+=vec3(.025,.070,.064)*spot(vec2((pos.x+.0019)/.0023,(pos.y-1.432)/.0024));
        float lip=spot(vec2(pos.x/.015,(pos.y-1.401)/.003));
        peach-=lip*vec3(.028,.104,.070);
        float curve=pos.y-1.40245-.0022*sq(pos.x/.016);
        float width=1.-smoothstep(.007,.014,abs(pos.x));
        float line=band(curve,.00068,.00041)*width;
        peach=mix(peach,vec3(.47,.205,.288),.78*line);
      #else
        float shadow=(1.-key)*.66+(1.-sky)*.49;
        float chin=smoothstep(1.335,1.39,pos.y)*(1.-smoothstep(.03,.065,abs(pos.x)));
        peach-=(shadow+.24*chin)*vec3(.076,.204,.179)*(.7+.30*face);
      #endif
      c=mix(base,peach,skin)+rim*sky*vec3(.045,.081,.093);
    #elif defined(IRIS)
      vec2 q=vec2(abs(pos.x)-.0334,pos.y-1.453)/vec2(.0143,.015);
      float r=length(q);
      float value=dot(base,vec3(.20,.52,.28));
      float blue=smoothstep(-.58,.9,q.y);
      vec3 iris=mix(vec3(.055,.68,.75),vec3(.196,.14,.39),blue);
      float caustic=spot((q-vec2(.05,-.58))/vec2(.68,.33));
      c=mix(vec3(.112,.082,.218),iris,smoothstep(.023,.42,value));
      c+=vec3(.077,.14,.25)*smoothstep(.44,.91,value);
      c+=eyes*(vec3(.056,.104,.10)*caustic+vec3(.065,.055,.15)*band(r-.69,.052,.047));
      c=mix(c,vec3(.084,.068,.21),.53*(1.-smoothstep(.23,.4,r)));
      c=mix(c,vec3(.078,.083,.205),smoothstep(.79,1.1,r)*.64);
      c=mix(c,vec3(.85,1.,1.),smoothstep(.67,.98,value)*min(1.,eyes));
      c+=eyes*vec3(.6,.59,.53)*spot((q-vec2(.49,-.30))/vec2(.066,.065));
      c+=eyes*vec3(.18,.24,.43)*spot((q-vec2(-.47,-.47))/vec2(.19,.12));
    #elif defined(SCLERA)
      float lid=smoothstep(1.449,1.463,pos.y);
      c=base-vec3(.029,.044,.028)-vec3(.189,.206,.142)*lid*(.46+.54*face);
      c-=vec3(.13,.14,.13)*fringe(pos)*face;
    #elif defined(FEATURE)
      c=base*vec3(.70,.59,.67)+vec3(.128,.063,.111);
    #elif defined(DETAIL)
      c=base;
    #elif defined(HAIR)
      float strand=texture2D(surface,tex).r;
      float brush=clamp((base.g-.50)*2.35,0.,1.);
      float shine=sky*.39+key*.20+brush*.27+.13*nl+.025;
      float lock=smoothstep(.08,.83,nv);
      float fiber=texture2D(fiberMap,tex).r-.5;
      float streaks=clamp(fiber*5.+.8*(brush-.62),-.45,.45);
      // Three cel bands, a cool underside and warm skylight on the crown.
      vec3 dark=vec3(.139,.224,.354);
      vec3 mid=vec3(.208,.514,.601);
      vec3 lit=vec3(.425,.79,.784);
      #ifdef PONYTAIL
        float ends=1.-smoothstep(.26,1.08,pos.y);
        mid=mix(mid,vec3(.247,.453,.717),ends*.72);
        lit=mix(lit,vec3(.495,.772,.951),ends);
        shine-=.04;
      #else
        float top=smoothstep(1.49,1.596,pos.y);
        float roots=smoothstep(1.56,1.592,pos.y);
        lit+=top*vec3(.218,.108,.096);
        shine+=.042*top-.21*roots-.08*(1.-lock);
        shine-=.09*(1.-smoothstep(1.414,1.494,pos.y));
      #endif
      c=mix(dark,mid,smoothstep(.04,.53,shine));
      c=mix(c,lit,smoothstep(.44,.96,shine));
      c+=vec3(.085,.103,.085)*(brush-.54)+vec3(.032,.045,.044)*(strand-.63);
      c+=vec3(.061,.054,.049)*streaks;
      c*=.90+.10*lock;
      #ifndef PONYTAIL
        // Short strokes follow the normal and the artist's strand mask. Use
        // derivatives to keep thin glints stable during head tracking.
        float slope=n.x-.68*pos.x*10.;
        float arc=pos.y-1.527-.019*sq(pos.x*10.)+.007*v.y+.004*slope+.004*sq(slope);
        float width=.0038*(.72+.22*n.x+.24*streaks+.23*strand);
        float split=smoothstep(.34,.84,nv)*smoothstep(.43,.93,sky);
        float reflection=split*smoothstep(.03,.83,brush+.22*strand-.45*abs(slope));
        float sweep=.45+.55*smoothstep(.07,.42,abs(slope)+.26*brush+.21*streaks);
        float gloss=band(arc,width,.00068)*reflection*sweep;
        gloss+=.35*band(arc+.0065,.00086,.00041)*split*strand;
        c=mix(c,vec3(1.,.996,.937),clamp(.65*hair*gloss,0.,.95));
        c+=hair*vec3(.137,.092,.069)*exp(-sq(arc*39.))*split;
        c+=hair*vec3(.034,.042,.040)*band(arc-.022,.0012,.0018)*split;
        c+=hair*vec3(.053,.063,.064)*band(arc+.036,.007,.012)*lock*sky;
      #else
        float streak=dot(n,normalize(vec3(-.37,.32,.83)+v));
        float shineLine=smoothstep(.87,.98,streak)*sky*hair;
        float backlit=smoothstep(.32,1.04,abs(n.x))*sky;
        c+=vec3(.068,.084,.106)*backlit*hair;
        c+=hair*vec3(.15,.124,.092)*band(pos.y-1.466+.036*sq(n.x),.011,.010)*shineLine;
        c+=vec3(.105,.094,.095)*shineLine;
        c+=vec3(.057,.075,.092)*smoothstep(.54,.88,abs(n.x))*key;
        float ribbon=pos.y-1.205+.051*n.x*n.x+.17*abs(pos.x)+.055*v.y;
        c+=vec3(.115,.086,.061)*shineLine*band(ribbon,.026,.018);
        c+=vec3(.143,.108,.102)*shineLine*band(ribbon+.043,.003,.004)*smoothstep(.53,.84,brush);
      #endif
      c=mix(c,tint,.42*rim*sky*rimPower);
      c=mix(c,vec3(.92,.80,.83),.085*smoothstep(1.28,1.59,pos.y));
    #else
      // A broad cloth lobe and a sharper, more reflective hardware lobe.
      float nh=max(0.,dot(n,normalize(v+l)));
      float reflected=smoothstep(.81,.97,nh);
      #ifdef HARDWARE
        c=base*(.80+.26*key)+tint*(.23*reflected+.24*rim+.16*smoothstep(.98,.99,nh));
      #else
        vec3 shade=mix(vec3(.53,.52,.72),vec3(.95,.94,1.02),sky);
        shade*=mix(vec3(.86,.85,.99),vec3(1.09,1.08,1.07),key);
        #ifdef SHIRT
          float cloth=smoothstep(.18,.62,base.r);
          c=base*shade;
          c+=cloth*(.085+.085*key)*vec3(1.,.94,.96);
          c+=vec3(.04,.05,.06)*reflected;
        #else
          float rough=texture2D(surface,tex).g;
          c=base*shade+vec3(.037,.024,.083);
          c+=vec3(.11,.106,.147)*reflected*(1.-rough*.68)*(.27+.73*sky);
          c+=vec3(.02,.019,.049)*smoothstep(.75,.90,n.y);
        #endif
        c+=tint*(.125*rim+.035*edge)*(.30+sky*.7);
      #endif
      float mint=smoothstep(.1,.45,base.g-base.r);
      c=mix(c,c*vec3(.97,.89,.90)+vec3(.03,.013,.032)*key,mint);
    #endif
    // A warm window light from behind, strongest along the left silhouette.
    float sun=smoothstep(.09,.75,dot(n,normalize(vec3(-.88,.32,-.48))));
    float wrap=smoothstep(-.025,.16,-pos.x+.4*(pos.y-1.25));
    c=mix(c,vec3(1.,.93,.84),(.16+.48*edge)*sun*sky*wrap*rimPower);
    c+=vec3(.053,.029,.016)*wrap*(.33+.67*sky);
    c*=exposure*vec3(1.+.07*warmth,1.+.011*warmth,1.-.082*warmth);
    gl_FragColor=vec4(clamp(c,0.,1.),1.);
  }`

function family(name: string) {
  if (name.startsWith('Hair')) return 'HAIR'
  if (name==='Face') return 'FACE'
  if (name==='Base') return 'SKIN'
  if (name==='Eye') return 'IRIS'
  if (name==='EyeWhite') return 'SCLERA'
  if (['Lashes','Eyebrows','Eyelids','Mouth'].includes(name)) return 'FEATURE'
  if (name==='Shirt') return 'SHIRT'
  if (['Leggings','Sleeves','Skirt'].includes(name)) return 'DARK'
  if (/Metal|Zip|ACC|EarPiece|Tie2|Nails/.test(name)) return 'HARDWARE'
  return 'DETAIL'
}

// The importer shares one position and normal accessor across all parts.
// A single back-face shell gives the character fine, coloured silhouette lines.
type RiggedMesh=SkinnedMesh<BufferGeometry,Material[]>
function contour(meshes: Mesh<BufferGeometry,MeshStandardMaterial>[],rig?:RiggedMesh) {
  const geo=new BufferGeometry()
  const {position,normal}=rig?.geometry.attributes??meshes[0].geometry.attributes
  geo.setAttribute('position',position)
  geo.setAttribute('normal',normal)
  const indices: number[]=[]
  const ink=new Float32Array(position.count*4)
  for (const mesh of meshes) {
    const group=family(mesh.material.name)
    if (['DETAIL','FEATURE','IRIS','SCLERA'].includes(group)) continue
    const style=group==='HAIR' ? [.104,.227,.33,.00071]
      : ['FACE','SKIN'].includes(group) ? [.63,.38,.41,.0009] : [.15,.136,.24,.0008]
    const ids=mesh.geometry.index!.array
    for (const id of ids) {
      indices.push(id)
      ink.set(style,id*4)
    }
  }
  geo.setIndex(indices)
  geo.setAttribute('ink',new Float32BufferAttribute(ink,4))
  const material=new ShaderMaterial({
    uniforms:{width:{value:1}},side:BackSide, polygonOffset:true, polygonOffsetFactor:1, polygonOffsetUnits:2,
    vertexShader:`
      ${skinning}
      uniform float width;
      attribute vec4 ink;
      varying vec3 colour;
      void main() {
        colour=ink.rgb;
        ${deform}
        float lengthScale=1.;
        #ifdef USE_SKINNING
          lengthScale=12.5;
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*vec4(transformed+objectNormal*ink.a*width*lengthScale,1.);
      }`,
    fragmentShader:`
      varying vec3 colour;
      void main(){ gl_FragColor=vec4(colour,1.); }`
  })
  if(!rig) return new Mesh(geo,material)
  for(const attr of ['skinIndex','skinWeight']) geo.setAttribute(attr,rig.geometry.getAttribute(attr))
  geo.morphAttributes=rig.geometry.morphAttributes
  const outline=new SkinnedMesh(geo,material)
  outline.bind(rig.skeleton,rig.bindMatrix)
  outline.morphTargetInfluences=rig.morphTargetInfluences
  outline.frustumCulled=false
  return outline
}

export function createCelLook(scene: Group,rig?:RiggedMesh) {
  const meshes: Mesh<BufferGeometry,MeshStandardMaterial>[]=[]
  scene.traverse(obj=>{
    if (obj instanceof Mesh && obj.material instanceof MeshStandardMaterial && obj.material.map)
      meshes.push(obj)
  })
  if(rig) {
    const uv=rig.geometry.getAttribute('uv'),ref=meshes[0].geometry.getAttribute('uv')
    if(uv.count!==ref.count || meshes.some(mesh=>!rig.material.some(m=>m.name===mesh.material.name)))
      throw Error('模型材质不匹配')
    for(let i=0;i<uv.count;i++) {
      if(uv.getX(i)!==ref.getX(i) || uv.getY(i)!==ref.getY(i)) throw Error('模型贴图坐标不匹配')
    }
    const baked=meshes[0].geometry.getAttribute('_hbs_light')
    if(baked) rig.geometry.setAttribute('_hbs_light',baked)
  }
  const bangs=fringeDepth(meshes.filter(m=>m.material.name.startsWith('HairBangs')).map(m=>m.geometry))
  const light={hair:{value:1},face:{value:1},eyes:{value:1},rimPower:{value:1},exposure:{value:1},warmth:{value:0}}
  const parts=meshes.map(mesh=>{
    const original=mesh.material
    const cel=new ShaderMaterial({
      defines:{[family(original.name)]:1,...(original.name.startsWith('HairTails') ? {PONYTAIL:1} : {})},
      side:original.side,vertexShader:vertex,fragmentShader:fragment,
      uniforms:{
        ...light,bangs:{value:bangs},fiberMap:{value:original.normalMap ?? original.map},
        pigment:{value:original.map},surface:{value:original.roughnessMap ?? original.map},
        cutoff:{value:original.alphaTest}
      }
    })
    // Older local conversions may have no baked light attribute.
    Object.assign(cel.defaultAttributeValues,{_hbs_light:[1,1]})
    return {mesh:mesh as Mesh,original,cel}
  })
  const shell=contour(meshes,rig)
  shell.visible=false
  const originals=rig?.material
  const mapped=originals?.map(m=>parts.find(p=>p.original.name===m.name))
  const pbr=mapped?.map((p,i)=>p?.original??originals![i])
  const toon=mapped?.map((p,i)=>p?.cel??originals![i])
  if(rig) {
    rig.add(shell)
    rig.material=pbr!
  } else scene.add(shell)
  function apply(active: boolean) {
    if (shell.visible===active) return
    if(rig) rig.material=active?toon!:pbr!
    else for (const {mesh,original,cel} of parts) mesh.material=active ? cel : original
    shell.visible=active
  }
  return {
    generic:false,
    apply(active:boolean,profile:RenderProfile) {
      apply(active)
      if (!active) return
      light.hair.value=profile.hair/62
      light.face.value=profile.face/55
      light.eyes.value=profile.eyes/60
      light.rimPower.value=profile.rim/55
      light.exposure.value=.7+profile.exposure*.006
      light.warmth.value=(profile.warmth-50)/50
      shell.material.uniforms.width.value=profile.outline/52
      shell.material.visible=profile.outline>0
    },
    dispose() {
      bangs.dispose()
      apply(false)
      if(rig) rig.material=originals!
      for (const {cel} of parts) cel.dispose()
      // The GLB owner disposes the shell and the shared base textures.
    }
  }
}
