import type { MeshToonMaterial } from 'three'
import type { RenderProfile } from './render-profile.ts'

// PMX models often share a texture atlas between clothes, irises and hair.
// Use the artist's material slots, never the atlas or a character-specific UV.
function family(name:string) {
  const id=name.normalize('NFKC').trim().toLowerCase().replace(/[\s._-]/g,'')
  if(id.endsWith('+') || /spa|overlay|ハイライト|高光/.test(id)) return 'overlay'
  if(/^(顔|颜|顏|脸|臉|face|facebase|顔肌)\d*$/.test(id)) return 'face'
  if(/^(目|星目|瞳|虹彩|眼睛?|瞳孔|eyes?|iris|pupil)\d*$/.test(id)) return 'eyes'
  if(/^(白目|眼白|eyewhite|sclera|睫|眉|二重|口舌|齿|歯|まつげ|眉毛|lashes|eyebrows|mouth)\d*$/.test(id)) return 'detail'
  if(/^(?:hair(?:bangs|tails|front|back)?|前髪|後ろ髪|横髪|髮|髪|头发|頭髮|发|刘海)\d*$/.test(id)) return 'hair'
  if(/^(肌|肌色|皮肤|skin)\d*$/.test(id)) return 'skin'
  return 'cloth'
}

// Keep the loader's alpha tests, blending, morph targets, skinning and colour management.
// The light is in world space so a tilted monitor cannot move the shadows.
const softLight=`
  vec3 n = inverseTransformDirection(normal,viewMatrix);
  vec3 v = inverseTransformDirection(normalize(vViewPosition),viewMatrix);
  vec3 l = normalize(vec3(-.47,.58,.81));
  float nl = dot(n,l);
  float nv = clamp(dot(n,v),0.,1.);
  float sky = smoothstep(-.36,.72,n.y);
  float sun = smoothstep(.08,.40,nl);
  float edge = 1.-smoothstep(.02,.35,nv);
  float glow = smoothstep(.12,.80,dot(n,normalize(vec3(-.84,.43,-.38))));
  vec3 pigment = diffuseColor.rgb;
  vec3 shade = mix(vec3(.49,.51,.68),vec3(.94,.92,.98),sun)+sky*.13;
  vec3 soft = pigment*shade;
  #if defined(PART_face) || defined(PART_skin)
    float shadow = (1.-smoothstep(-.36,.34,nl))*.73 + (1.-sky)*.27;
    soft = pigment * (vec3(1.05,.972,.98)-vec3(.12,.30,.25)*shadow*ecFace);
  #elif defined(PART_hair)
    float arc = n.y - .22 - .23*(1.-nv);
    float band = 1.-smoothstep(.025,.13+fwidth(arc),abs(arc));
    float shine = smoothstep(.12,.78,nv)*smoothstep(-.12,.86,nl);
    soft += ecHair*shine*(.15*band+.07*sky)*mix(vec3(.72,.81,1.),pigment,.48);
  #elif defined(PART_eyes)
    float value = dot(pigment,vec3(.21,.72,.07));
    soft = pigment*(.85+.48*ecEyes*smoothstep(.05,.75,value));
    soft += vec3(.10,.16,.20)*ecEyes*smoothstep(.46,.86,value);
  #elif defined(PART_detail)
    soft = pigment;
  #endif
  #if !defined(PART_eyes) && !defined(PART_detail)
    soft += vec3(.16,.21,.30)*glow*(.28+edge)*ecRim;
    soft *= 1.-ecOutline*edge*.66;
  #endif
  outgoingLight = soft*ecExposure*vec3(1.+ecWarmth*.14,1.,1.-ecWarmth*.15);
`

export function createMmdLook(mesh:{material:MeshToonMaterial[]}) {
  const original=mesh.material
  const slots=original.map(m=>family(m.name))
  if(!slots.includes('face') || !slots.includes('hair') || !slots.includes('eyes')) return
  const uniforms={ecHair:{value:1},ecFace:{value:1},ecEyes:{value:1},ecOutline:{value:.5},
    ecExposure:{value:1},ecWarmth:{value:0},ecRim:{value:1}}
  const declare=Object.keys(uniforms).map(name=>'uniform float '+name+';').join('\n')
  const toon=original.map((base,i)=>{
    if(slots[i]==='overlay') return base
    const mat=base.clone()
    mat.color.multiplyScalar(1/.72) // Undo the original MMD light compensation.
    mat.customProgramCacheKey=()=>'soft-mmd-'+slots[i]
    mat.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,uniforms)
      shader.fragmentShader='#define PART_'+slots[i]+'\n'+declare+'\n'+
        shader.fragmentShader.replace('#include <opaque_fragment>',softLight+'\n#include <opaque_fragment>')
    }
    return mat
  })
  return {
    generic:true,
    apply(active:boolean,p:RenderProfile) {
      mesh.material=active?toon:original
      if(!active) return
      uniforms.ecHair.value=p.hair/62
      uniforms.ecFace.value=p.face/55
      uniforms.ecEyes.value=p.eyes/60
      uniforms.ecOutline.value=p.outline/100
      uniforms.ecExposure.value=.4+p.exposure*.012
      uniforms.ecWarmth.value=(p.warmth-50)/50
      uniforms.ecRim.value=p.rim/55
    },
    dispose() {
      mesh.material=original
      toon.forEach((m,i)=>{if(m!==original[i]) m.dispose()})
    }
  }
}
