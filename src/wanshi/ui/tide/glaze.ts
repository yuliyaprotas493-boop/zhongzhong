// The same optical model is compiled by both render backends. No noise map,
// albedo, environment image, LUT, screen capture or sampled picture.
// Half a million fragment evaluations become at most 6,656 vertices of continuous
// light. There is no stage where the sky is baked into an image.
// Portrait sees less than half the angle of a wide screen. Keep the
// sample spacing of the skyline, not extra columns outside the scene.
export const columns=102,narrow=66
export const strip=(s:Float32Array)=>((s[0]*10<s[1]*8?narrow:columns)+2)*64
const finish=`
float grit(vec2 p){
 return fract(52.9829189*fract(.06711056*p.x+.00583715*p.y));
}

vec3 grain(vec3 color,vec2 pixel){
 return color+vec3((grit(floor(pixel))-.5)*.013);
}`
const orb=`
// One event, not a second scene. Distances here are measured in picture heights.
// Curvature is zero outside the committed crossing. At the full bend the top of
// the same ridge, the same stalk and the selected seed meet in one projection.
vec4 bendWorld(float a,float t){
 float arrive=smoothstep(.025,.364,t);
 float leave=smoothstep(.748,.997,t);
 float radius=min(.388*a,.286);
 return vec4(.012*radius,.545+.147*leave,radius*(1.+2.31*leave),arrive);
}
float crestHeight(float x,vec4 land){
 float d=(x-land.x)/land.z;
 float edge=1.-sqrt(max(.013,1.-d*d));
 return land.y+min(.19,land.z*edge)+.00138*sin(103.*x+.5)-.00139*sin(46.*x)-.0039*sin(13.*d+.94);
}
// Spend the same number of columns where the camera now focuses.
float interior(float uv,float a,float phase){
 if(phase<=0.){return uv;}
 float f=2.*uv-1.;
 float b=1.-min(.99,.761/a);
 return .5+.5*f*(1.-phase*b*(1.-f*f*f*f));
}`
const air=orb+`
// Mist is evaluated along the actual camera ray, not a scrolling texture.
// The distance between this layer and the meadow is what makes the soft
// light appear between different stems as the camera moves around the crown.
float knot(vec2 p){
 vec3 a=fract(vec3(p.x,p.y,p.x)*vec3(.1031,.103,.0973));
 vec3 b=a+vec3(dot(a,a.yzx+vec3(33.33)));
 return fract((b.x+b.y)*b.z);
}
float mist(vec2 u){
 vec2 g=floor(u);
 vec2 t=fract(u);
 vec2 f=t*t*(vec2(3.)-2.*t);
 float a=mix(knot(g),knot(g+vec2(1.,0.)),f.x);
 float b=mix(knot(g+vec2(0.,1.)),knot(g+vec2(1.,1.)),f.x);
 return mix(a,b,f.y);
}
// Pack the same small sky grid along optical contours. Duplicate rows
// concentrate nearly all detail at the three ridgelines. We do not shade
// full-screen fragments for terrain and do not composite a second pass.
vec4 divide(vec4 s,vec4 projected,float uv,vec4 land){
 float a=s.x/s.y;
 vec2 drift=projected.xy/projected.w*vec2(.5*a,-.5);
 float x=(uv-.5)*a;
 float z=sin(s.z*2.);
 float u=x-drift.x*1.29+.036*z;
 float v=x-drift.x*.89+.023*z;
 float w=x-drift.x*.48+.018*z;
 float hazeCoast=smoothstep(.688,1.43,a);
 float sun=.121-.076*hazeCoast+.037*z;
 float basin=1./(1.+38.*(u-sun)*(u-sun));
 float edge=.51+.49*sin(7.4*u+.7*sin(6.2*u));
 // Compress the off-axis part of the vista, not the ridgeline. A
 // hard clamp flattens a whole ridge into a straight edge at high pitch.
 float drop=drift.y/(1.+8.8*max(0.,abs(drift.y)-.038));
 float blue=drop*1.29+.427+.041*basin+.019*edge-.0087*sin(35.48*u+1.84)-.0048*sin(93.*u+1.44)-.0022*sin(183.*u-.55);
 // A long, soft slope slides across the valley. Its near edge points
 // towards the saddle instead of repeating the far silhouette.
 float mid=drop*.89+.531-.052*sin(6.43*v-.22)-.012*sin(15.67*v-.26)-.0038*sin(51.2*v+1.74);
 float pine=drop*.48+.61-.048*sin(8.29*w+2.43)-.0096*sin(26.1*w-1.31)-.0031*sin(74.86*w+.69);
 float water=1./(1.+95.*(u-sun)*(u-sun));
 float b=clamp(blue,.309,.601);
 float m=clamp(mid,b+.016,.689);
 float front=clamp(pine,m+.021,.784);
 if(land.w>0.){
  float rise=crestHeight(x,land);
  float middle=rise+.018+.0038*sin(38.*x+2.15)+.00177*sin(85.*x+1.16);
  float near=middle+.032+.012*sin(18.*x+3.35)+.0034*sin(53.*x-1.43);
  b=mix(b,rise,land.w);
  m=mix(m,middle,land.w);
  front=mix(front,near,land.w);
 }
 return vec4(b,m,front,water);
}
float lens(float row,vec4 edge){
 float top=edge.x;
 float mid=edge.y;
 float low=edge.z;
 if(row<15.){
  float f=row/15.;
  return (top-.009)*f*(1.21-.21*f);
 }
 if(row<16.){return top-.009;}
 if(row<17.){return top-.002;}
 if(row<18.){return top+.005;}
 if(row<19.){return .5*(top+mid);}
 if(row<20.){return mid-.006;}
 if(row<21.){return mid+.003;}
 if(row<22.){return mix(mid,low,.289);}
 if(row<23.){return mix(mid,low,.618);}
 if(row<24.){return low-.004;}
 if(row<25.){return low+.004;}
 if(row<26.){return low+.036;}
 if(row<27.){return low+.081;}
 if(row<28.){return low+.132;}
 return mix(low+.132,1.,(row-27.)/5.);
}
// Atmospheric perspective is local to a short vertical band. Far hills
// bathed in suspended water, a shaded fold, then the dark foreground bank.
vec3 haze(vec3 c,vec4 horizon){
 if(horizon.x>-.02&&horizon.z<.137){
  float fog=.41+.59*horizon.w;
  vec3 silver=c*vec3(1.06,.89,.69)+vec3(.087,.149,.251);
  float revealed=smoothstep(-.007,.004,horizon.x);
  float day=smoothstep(.069,.572,c.g);
  float mid=smoothstep(-.005,.002,horizon.y);
  float near=smoothstep(-.0031,.0023,horizon.z);
  float valley=1.-smoothstep(.014,.132,horizon.z);
  float line=1./(1.+132811.*horizon.x*horizon.x);
  float cut=1./(1.+3445.*horizon.y*horizon.y);
  float fold=1./(1.+1524.*horizon.z*horizon.z);
  vec3 air=mix(c*vec3(.36,.513,.724)+vec3(.025,.074,.126),silver,(cut*.417+.228)*fog*day);
  vec3 lee=mix(c*vec3(.24,.36,.521)+vec3(.022,.05,.111),silver,.46*fold*day*fog);
  vec3 bank=c*vec3(.218,.374,.45)+vec3(.017,.039,.078);
  vec3 hill=mix(c,air,(.49+.19*day)*revealed);
  hill=mix(hill,lee,(.85-.31*horizon.w)*mid);
  hill=mix(hill,bank,.856*near);
  return mix(c,hill+silver*line*.114*day*fog*(1.-mid),valley);
 }
 return c;
}

// Blur the dark atmosphere into scattered light over the tilted far slope.
// Sunlight travels *along* the fine rim as the suspended seed touches ground.
vec3 sunrise(vec3 sky,vec2 st,vec4 edge,vec4 land,vec4 tint,float t){
 if(land.w<=0.){return sky;}
 float x=st.x;
 float y=st.y-edge.x;
 float u=(x-land.x)/land.z;
 float side=1.-smoothstep(.713,1.035,abs(u));
 float dawn=smoothstep(.389,.785,t);
 float spread=.117+.92*dawn;
 float sun=1./(1.+6.9*(u+.021)*(u+.021));
 float source=abs(u+.145);
 float touch=smoothstep(.35,.444,t);
 float trace=1.-smoothstep(spread-.29,spread+.23,source);
 float grain=mist(vec2(22.*x,36.*st.y+sin(17.*x)));
 vec3 gold=mix(vec3(1.,.694,.339),tint.xyz,.131);
 vec3 high=vec3(.524,.834,1.);
 vec3 deep=vec3(.02,.053,.105);
 vec3 twilight=mix(deep,vec3(.078,.192,.326),.255+.47*sun+.22*grain);
 vec3 ocean=mix(deep,vec3(.051,.24,.372),.23+.55*sun+.17*grain);
 float halo=1./(1.+578.*y*y);
 float outer=1./(1.+34.*y*y);
 float glint=1./(1.+8761.*y*y);
 float warm=1./(1.+638.*y*y+22.*(u-.032)*(u-.032));
 vec3 field=mix(twilight,sky,.197+.206*grain+.012*outer);
 field=field+outer*high*(.069+.157*sun)*side;
 field=field+halo*mix(high,gold,sun)*(.21+.142*sun)*side;
 field=field+gold*warm*(.102+touch*.214);
 vec3 base=ocean*(.286+.714*exp2(-35.*max(.0,y)));
 float s1=smoothstep(-.001,.004,y);
 float s2=smoothstep(-.003,.006,st.y-edge.y);
 float s3=smoothstep(-.004,.007,st.y-edge.z);
 vec3 ridge=mix(high,gold,sun*trace*.756);
 vec3 rock=base+ridge*(.21+.22*sun)*(1.-s2)+high*(.09+.148*sun)*(1.-s3);
 vec3 misted=high*(.26+.11*grain)+gold*trace*.39;
 vec3 surface=mix(field,rock,s1*side*(1.-smoothstep(.096,.293,st.y-land.y)));
 surface=surface+misted*glint*side*(.22+.27*trace*touch);
 surface=surface+gold*sun*side*halo*trace*dawn*.084;
 // Compress the silver rim before the shadow. Project it along the
 // slope, to the left of the source. The axis contracts as height falls.
 vec3 over=max(vec3(0.),surface-vec3(.646,.691,.76));
 surface=surface-over+over/(vec3(1.)+3.72*over);
 float highness=1.-smoothstep(.204,.402,t);
 float foot=u+.145-.097*highness;
 float penumbra=(foot+.091*highness+.037)/(.084+.123*highness);
 float depth=(y-.006)/(.008+.019*highness);
 float slide=smoothstep(.15,.381,t)/(1.+penumbra*penumbra+depth*depth);
 float root=1./(1.+824.*foot*foot+34871.*y*y);
 surface=surface*(1.-.428*slide-.43*touch*root-.144*smoothstep(.61,.889,st.y));
 return mix(sky,surface,land.w);
}

vec3 tone(vec2 uv, vec4 s, vec4 sky, vec4 tint, vec4 body, vec4 stepper, vec4 press, vec4 projected){
 float t=s.w;
 float az=s.z;
 float front=sky.x;
 float a=s.x/s.y;
 float h=smoothstep(.68,1.35,a);
 float w=min(.76,max(.33,a));
 vec2 ray=(uv-vec2(.5))*vec2(a,1.)-projected.xy/projected.w*vec2(.5*a,-.5);
 float x=ray.x;
 float y=ray.y+.5;
 // The waxing edge of a cloud interrupts a light source just out of focus.
 // High cloud moves slowly; the unlit underside travels on a faster current.
 float drift=.008*t;
 float yaw=.031*sin(az*2.)+.012*sin(t*.33);
 float horizon=.455+.033*h+.057*sin(x*10.1-.97)+.74*yaw;
 float west=x+.27*y-.55*yaw;
 float east=x-.25*y+yaw;
 float arch=mist(vec2(4.1*x+drift,4.9*y-.17+drift*.31));
 float low=mist(vec2(16.*west-drift*2.7+arch,25.*y+.61*arch));
 float edge=mist(vec2(24.*west+1.7*arch-drift*4.,38.*y+.91*low));
 float volume=.64*arch+.26*low+.1*edge;
 float sand=mist(vec2(7.5*east-.62*drift,11.8*y+1.32*arch));
 float slope=mist(vec2(17.*east+1.67*sand-1.89*drift,24.*y+2.4*sand));
 float distant=y-horizon+.216*(volume-.48);
 float shelf=y-horizon-.064+.112*(sand-.35)+.063*(slope-.41)+.047*sin(x*11.6);
 float cover=smoothstep(-.029,.036,distant);
 float bank=smoothstep(-.025,.013,shelf);
 float flareX=.269*w-.136*h+.008*sin(.21*t+.44)+.065*body.w;
 float flareY=.452-.021*h+.03*yaw;
 vec2 light=vec2((x-flareX)*1.19,(y-flareY)*1.71);
 float range=dot(light,light);
 float back=1./(1.+19.*range);
 float amber=1./(1.+235.*range);
 float crest=1./(1.+2800.*min(distant*distant,shelf*shelf));
 float air=1./(1.+17.*(y-.46)*(y-.46));
 float wet=sky.w;
 vec3 blue=vec3(.024,.071,.172);
 vec3 noon=vec3(.194,.433,.698);
 vec3 ice=vec3(.497,.776,.919);
 vec3 field=vec3(.015,.061,.108);
 vec3 dawn=mix(vec3(1.,.697,.371),tint.xyz,.266);
 vec3 c=mix(blue,noon,air*(.36+.26*volume)+.083*back);
 c=mix(c,ice,back*(.27+.25*volume));
 // A second light behind the crown. The fan is occluded by advancing
 // mist, so different rays have different edges and extinction lengths.
 float beam=(x-.026+.627*y)/(w+.267*y)+.19*yaw;
 float fold=.5+.5*sin(beam*11.8+.88*sin(beam*5.3-.29*t)+.72*sin(.218*t)+.37*arch);
 float pocket=.5+.5*sin(beam*37.+2.05*sin(beam*6.1+.124*t)+.156*t);
 float spread=smoothstep(-.396,.174,beam)*(1.-smoothstep(.421,1.21,beam));
 float key=spread*(.211+.447*fold+.121*pocket+.24*arch);
 float shade=1.-.6*smoothstep(.34,.81,y);
 float high=mist(vec2(5.1*x+2.7*y+.127*low-.082*arch-drift,19.8*y-7.23*x+1.35*arch+drift*1.57));
 float vapor=high*high*(.3+.7*volume);
 c=c+ice*key*shade*(.372+.172*front+.223*vapor);
 c=c+mix(ice,dawn,vapor*.53)*vapor*(.164+.27*back);
 c=c+mix(ice,tint.xyz,.47)*(.12*back+.133*key)*max(.0,sky.z);
 c=c+(dawn-ice)*(.22+.33*front)*back;
 vec3 cloud=mix(vec3(.059,.134,.277),ice,.42*volume+back*.16+.13*edge);
 c=mix(c,cloud,.76*cover);
 vec3 under=mix(vec3(.053,.115,.235),vec3(.157,.389,.583),.12+.32*sand+.37*slope+.133*key);
 c=mix(c,under,bank*.93);
 c=c+(.19*back+.072*key)*crest*crest*mix(ice,dawn,back*.74);
 float corona=1./(1.+433.*light.x*light.x+1021.*light.y*light.y);
 c=c+dawn*amber*(.441+.168*crest)*(.98-.64*bank);
 c=c+mix(dawn,vec3(1.,.83,.59),.49)*corona*(.463+.157*edge)*(1.-.46*cover);
 c=c+(.119*fold-.041)*(.27+key)*ice*shade;
 // Soft film shoulder: preserve tone in the silver lining instead of
 // clamping a ragged patch of the sky to display white.
 vec3 over=max(vec3(.0),c-vec3(.715));
 c=c-over+over/(vec3(1.)+over*4.54);
 
 // Ragged tops catch the oblique light. The shadow above is as important
 // as the narrow bright seam; avoid a free-floating white sun disc.
 float rift=y-.568-.035*sin(8.4*x)+.033*(slope-.5)+.034*(low-.43);
 float ribbon=1./(1.+4200.*rift*rift);
 float valley=smoothstep(-.012,.009,rift);
 vec3 rim=mix(ice,dawn,back);
 c=mix(c,vec3(.062,.144,.239)+vec3(.102,.173,.242)*edge,valley*.88);
 c=c+rim*ribbon*(.07+.31*back)*(.38+.61*arch);
 c=mix(c,c*vec3(.32,.43,.68)+vec3(.028,.046,.096),wet*.88);
 vec2 origin=vec2((uv.x-.5)*a-body.x+.5,uv.y-body.y);
 float sphere=length(origin)/body.z;
 float veil=smoothstep(.43,1.22,sphere);
 float scatter=exp(-abs(sphere-.79)*5.34);
 c=c*(.62+.38*veil);
 c=c+mix(ice,tint.xyz,.38)*(.19*scatter+.044*sky.y*key);
 float shadow=smoothstep(.539+.042*h,.784+.04*h,y+.63*yaw+.033*sin(x*8.+.65));
 vec3 root=mix(field,vec3(.079,.247,.377),.26*key+.06*low+.19*back);
 c=mix(c,root,shadow);
 float frontGrass=smoothstep(.70,.974,y-.047*sin(x*12.+.04*t));
 c=mix(c,vec3(.009,.031,.065),frontGrass*.88);
 float ignite=stepper.x*.031+stepper.w*.054;
 c=c+(ignite+stepper.y*.33)*vec3(.55,.78,1.)*(scatter+key*.51);
 float age=clamp(press.z,0.,1.);
 float touch=length((uv-press.xy)*vec2(a,1.));
 c=c+tint.xyz*(1.-age)*(1.-age)*press.w*.23/(1.+1700.*touch*touch);
 float vignette=1.-.38*smoothstep(.2,.86,length(vec2(1.03*x,y-.47)));
 return c*vignette;
}
`
const grass=orb+`

// Only a tuft close to the light is read as a landmark. Its root remains
// on the bent silhouette; the others turn to short silver grasses.
vec4 foothold(vec4 pos,vec4 root,vec4 form,float f,vec4 s,vec4 action){
 float a=s.x/s.y;
 vec4 land=bendWorld(a,action.y);
 if(land.w<=0.){return pos;}
 float p=root.x;
 float d=root.y;
 float tuft=(1.-step(.008,abs(p-.352)))*(1.-step(.062,abs(d-1.32)));
 float u=mix(1.82*p,.428+(p-.352)*2.,tuft);
 float x=land.x+u*land.z;
 float y=crestHeight(x,land)+.013+.002*form.z;
 float arc=.167*sin(s.w+5.*form.z)+.586*form.x;
 float leaf=1.-step(.24,form.w);
 float spread=tuft*leaf;
 float wave=.216-.362*smoothstep(.31,.694,action.y)+.121*sin(3.*f+1.67*s.w);
 float dip=.289+.078*smoothstep(.38,.653,action.y);
 // Blades move from their roots, not as a patch. Pressure reaches
 // the tip first; neighbouring blades relax a little later.
 float gap=u+.145;
 float tuftlet=exp2(-69.*gap*gap);
 float lag=action.y-.426*abs(gap);
 float dent=smoothstep(.333,.438,lag);
 float spring=smoothstep(.452,.663,lag);
 float settle=1.+tuftlet*(.691-.978*dent+.623*spring);
 float scale=land.z*f*root.w*mix(.417,2.33,tuft)*(1.-dip*spread)*settle;
 float outwards=clamp(16.*gap,-1.,1.);
 float press=outwards*tuftlet*(1.12*dent-.991*spring)*f;
 float offset=(.14+.69*f)*arc+.81*wave*f+spread*(form.z-.551)*1.16*f+press;
 float tx=x+scale*(u*.437+offset);
 float ty=y-scale*(1.-.31*offset*offset-.27*u*u-.173*spread*f);
 vec2 p0=vec2(tx*2./a,1.-ty*2.)*pos.w;
 return vec4(mix(pos.xy,p0,land.w),pos.zw);
}
// A bright ear behind the thin crown is partially obscured. The
// foreground is never flattened into this haze; it passes in front.
vec4 behind(vec4 p,vec4 dye,vec4 root,vec4 body,vec4 s){
 vec2 q=.5*p.xy/p.w*vec2(s.x/s.y,-1.)+vec2(.5)-body.xy;
 float r=body.z*body.z;
 float crown=(1.-smoothstep(.221*r,.699*r,dot(q,q)))*smoothstep(.988,1.181,root.y);
 return vec4(dye.xyz*(1.-.613*crown),dye.w*(1.-.542*crown));
}
float stalkScale(vec4 root,vec4 action){
 float tuft=(1.-step(.008,abs(root.x-.352)))*(1.-step(.062,abs(root.y-1.32)));
 return mix(1.,.279+.789*tuft,smoothstep(.025,.364,action.y));
}

float ripple(float x,float t,float v){
 return v*(.46*sin(.85*t-.45*x)+.29*sin(1.341*t+.16-.86*x)+.25*sin(2.64*t+1.9-1.09*x));
}
vec4 rachis(vec4 root,vec4 form,float f,vec4 s,vec4 key,vec4 action){
 float a=s.x/s.y;
 float scale=1./min(.523*a,.236+.078*smoothstep(.67,1.31,a));
 float p=root.x;
 float d=root.y;
 float span=root.w;
 float room=1.-smoothstep(.91,1.7,d);
 float wind=ripple(p*5.4+d*1.3,s.w,key.w);
 float drift=.083+.189*wind+.104*sin(s.w*1.28+6.*form.z)+action.y*.56+action.w*.073;
 float bend=form.x+.74*drift*f+.12*form.z;
 float x=p*a+f*span*bend;
 float y=.5-root.z+f*span*(1.-.29*f*bend*bend);
 float radius=scale*d;
 float flank=(1.-f)*.0035+.00044;
 float plume=smoothstep(.502,.784,f)*(1.-smoothstep(.88,1.054,f))*form.w;
 float focus=abs(d-1.);
 float defocus=.0022*focus+.0058*(1.-smoothstep(.59,.91,d))+.0019*action.x;
 float width=1.+.39*smoothstep(.681,1.53,a)+.67*(1.-smoothstep(.54,.91,d));
 float size=width*(flank*(1.58-1.08*form.y)+plume*.0096)*(.85+.86*room);
 return vec4(x*radius,y*radius,(1.-d)*6.52-f*span*(form.z-.36)*radius,max(size+defocus,.0017));
}
vec4 dew(vec4 root,vec4 form,float f,vec4 s,vec4 key,vec4 action,vec4 sky){
 float d=root.y;
 float p=root.x;
 float v=form.z;
 float plume=form.w*smoothstep(.6,.78,f);
 float bend=.5+.5*sin(6.4*p-2.16*d-.82*s.w+v*.53);
 float wide=smoothstep(.681,1.53,s.x/s.y);
 float under=1./(1.+59.*(p+.32)*(p+.32));
 float reach=1./(1.+60.*(p-.321)*(p-.321))+.73*wide*under;
 float height=1.-smoothstep(.466,.602,root.z-f*root.w);
 float direct=(.27+.74*reach)*(.346+.628*bend)*(.37+.63*form.y)*(1.-.6*sky.w);
 float crown=pow(f,3.)*(.59+plume);
 float sparkle=smoothstep(.86,1.,sin(1.37*s.w+p*8.+v*81.+s.z))*.78;
 float lite=direct*crown*(.75+.875*height+sparkle+.29*action.x);
 float depth=smoothstep(.96,2.38,d);
 float outer=1.-smoothstep(.67,.99,d);
 vec3 old=mix(vec3(.006,.024,.052),vec3(.067,.185,.31),depth);
 vec3 mid=mix(vec3(.021,.127,.153),vec3(.229,.49,.617),.52*depth+.31*form.z);
 vec3 h=mix(vec3(.59,.86,1.),key.xyz,.44+.31*form.w);
 vec3 rod=mix(old,mid,f*(.31+.61*bend))+.12*key.xyz*height;
 vec3 blade=mix(rod,h,min(.97,lite))+.17*h*lite;
 float density=(.692+.27*v+.31*plume)*(1.-.185*depth-.091*outer);
 density=density*(.86+.25*form.w+.282*wide*under+.12*outer);
 float falloff=(1.-smoothstep(.92,1.,f))*smoothstep(.001,.31,f);
 if(action.y>0.){
  float part=smoothstep(.025,.364,action.y);
  float tree=(1.-step(.008,abs(p-.352)))*(1.-step(.062,abs(d-1.32)));
  float ray=1.-smoothstep(.39,.56,abs(p));
  vec3 gold=mix(vec3(1.,.789,.515),key.xyz,.226);
  blade=mix(blade,mix(vec3(.069,.132,.181),gold,(.658-.434*tree)*f+.482*plume),part);
  float fold=exp2(-69.*(1.82*p+.145)*(1.82*p+.145));
  density=mix(density,(.47+.751*tree+.157*plume+.264*fold)*ray,part);
  falloff=mix(falloff,(1.-smoothstep(.91,1.,f))*smoothstep(.0,.058,f),part);
 }
 return vec4(blade,density*falloff);
}`
const awn=`
// A stalk is a strip in 3D. Tiny, alternating bracts are resolved
// optically within its footprint, not by drawing independent particles.
vec4 fieldLight(vec4 dye,vec3 hair){
 float h=hair.x;
 float d=h*h;
 float veil=exp2(-6.1*d);
 float opacity=veil;
 float glint=.0;
 if(hair.z>.05&&hair.y>.5){
  float l=abs(h);
  float wing=smoothstep(.524,.808,hair.y)*hair.z;
  float u=hair.y-hair.x*hair.x*.157-.067*l;
  float z=fract(u*(14.32+3.2*hair.z)+.514*step(.0,h)+.297*hair.y*hair.z);
  float hull=smoothstep(.132,.613,z)*(1.-smoothstep(.68,.992,z));
  float distance=d*(1.91+3.9*l);
  float soft=exp2(-distance);
  float near=exp2(-32.*d);
  opacity=mix(veil,.56*veil+.57*near+.664*soft*hull,wing);
  glint=.314*hull*wing*(.32+l);
 }
 float alpha=min(.98,opacity*dye.w);
 return vec4((dye.xyz+glint*vec3(.86,.92,1.))*alpha,alpha);
}`
const hair=`
vec3 world(vec3 p, vec4 bx, vec4 by, vec4 bz, vec4 opt){
 float fold=mix(1.0,opt.w,smoothstep(.55,.72,p.y));
 // Only an airborne fruit flares at its base. All of the tightly packed
 // achenes remain the same length. The transition follows the real lift.
 float stretch=1.0+1.19*smoothstep(1.0,1.22,opt.w)*(1.0-smoothstep(.045,.17,p.y));
 return vec3(bx.w,by.w,bz.w)+bx.xyz*(p.x*fold)+by.xyz*(p.y*stretch)+bz.xyz*(p.z*fold);
}
vec3 beam(vec4 code, vec4 bx, vec4 by, vec4 bz, vec4 opt, vec4 dims, vec3 sideX, vec3 sideY){
 vec3 axis=code.xyz*2.0-vec3(1.0);
 vec3 dir=bx.xyz*axis.x+by.xyz*axis.y+bz.xyz*axis.z;
 vec2 across=vec2(-dot(dir,sideY),dot(dir,sideX));
 vec2 n=across/max(.01,length(across));
 float mat=floor((code.w*255.0+.5)/64.0);
 float px=clamp(min(dims.x,dims.y)/548.0,.78,1.89);
 float width=(1.07+.25*min(mat,1.0)+9.1*max(.0,mat-1.0))*px;
 return vec3(n,width+min(1.15,opt.y)*4.78*px);
}
vec3 light(vec3 p,vec4 opt,vec4 code,vec3 rib,vec4 tint,vec4 sky,vec4 dims){
 float mat=floor((code.w*255.0+.5)/64.0);
 float opacity=(code.w*255.0-64.0*mat)/63.0;
 float hot=max(.0,opt.z);
 float axial=smoothstep(.05,.9,p.y);
 float sparkle=.5+.5*sin(19.6*code.x+36.3*code.y+12.0*code.z+.47*dims.w);
 vec3 white=mix(vec3(.73,.86,.96),vec3(.936,.981,1.0),axial);
 vec3 silk=mix(white,tint.xyz,.076+min(.47,hot*.46));
 float quantity=opacity*opt.x*(.212+.201*sparkle)/(1.0+opt.y*3.02);
 if(mat>.5&&mat<1.5){
  // The distant floating seeds must not disconnect their ovary from
  // their crown. Preserve a little of their pale warm beak in soft focus.
  float farSeed=step(opt.z,-.06);
  quantity=quantity*(.26+.58*opt.x)*(.54+.44*axial)+farSeed*.09;
  silk=mix(vec3(.93,.72,.52),silk,axial);
 }
 if(mat>1.5){quantity=quantity*.65;silk=mix(tint.xyz,vec3(1.0),.63);}
 return silk*quantity;
}
vec3 rind(vec3 p,vec4 opt,vec4 code,vec4 tint,float flight){
 float high=clamp(opt.x,.3,1.32);
 vec3 surface=code.xyz*(.39+.41*high)+tint.xyz*max(.0,opt.z)*.17;
 float backlight=(1.0-smoothstep(.99,1.24,opt.w))*smoothstep(.08,.62,flight)*step(-.001,p.y);
 // A backlit rib stays amber, but the opaque belly remains dark. Only
 // the selected fruit spans this interval of the optical fold variable.
 float lead=smoothstep(1.066,1.119,opt.w)*smoothstep(.146,.366,flight);
 vec3 rindColor=code.xyz*vec3(.905,.75,.593)+vec3(.022,.019,.028);
 return mix(mix(surface,mix(vec3(.87,.91,1.0),tint.xyz,.31),backlight*.86),rindColor,lead);
}
`
const pollen=`
// A highlight travels on the tip of the actual 12th fibre of each
// pappus, so reversing/rewinding never leaves a screen-space lens flare.
vec4 mote(vec4 bx,vec4 by,vec4 bz,vec4 opt,vec4 tip){
 vec3 p=vec3(bx.w,by.w,bz.w);
 vec3 worldTip=p+bx.xyz*tip.x*opt.w+by.xyz*tip.y+bz.xyz*tip.z*opt.w;
 return vec4(worldTip,1.0);
}
vec2 refractLight(vec4 opt,vec4 dims,vec4 sky,float seed){
 float hero=smoothstep(1.0,1.2,opt.w);
 float key=sin(.827*dims.w+seed*33.5+dims.z*2.0);
 float sparkle=smoothstep(.817,1.0,key);
 float focus=clamp(1.0-opt.y*.94,.0,1.0);
 float peak=(.27+.83*focus)*(.022+sparkle*.617+hero*.681);
 float size=.0041+.0027*focus+.0027*sky.w+.013*hero;
 return vec2(max(1.4,dims.y*size),peak);
}
float hash(float n){return fract(sin(n*.217+29.1)*4651.927);}
vec4 dance(float k,vec4 s,vec4 sky,vec4 body,vec4 p,vec4 press,vec4 projected){
 float t=s.w,az=s.z;
 float seed=hash(k+971.0);
 float z=hash(k+771.0);
 float y0=hash(k+45.0);
 float x0=hash(k+611.0);
 float speed=.003+.019*z;
 float wet=step(.17,seed);
 float yy=fract(y0+t*speed*(wet*3.8-1.0)+.033*sin(k+1.14*t));
 float xx=fract(x0+az*.061+speed*t*.43+.032*sin(k*.387+.49*t)+.057*p.x);
 float airZ=step(.74,seed);
 float radius=mix(.00094+.00211*z,.004+.024*z*z,airZ);
 float alpha=mix(.15+.43*z,.037+.058*z,airZ)*(.69+.31*sin(2.0*t+k));
 if(k<18.0){
  float elapsed=clamp(press.z,.0,1.0);
  float distance=(.017+.12*z)*elapsed;
  xx=press.x+cos(k*4.31)*distance*s.y/s.x;
  yy=press.y+sin(k*4.31)*distance-.076*elapsed;
  radius=.0008+.0028*seed;
  alpha=press.w*(1.0-elapsed)*.84;
 }
 if(k>=18.0){
  // A nearer mote travels across distant vapour, not with the glass.
  // Wrap in an outer guard band so a soft, out-of-focus disc never snaps.
  vec2 flow=projected.xy/projected.w*vec2(.5,-.5);
  float motion=(.388-.53*airZ-.94*z*z)*(1.-smoothstep(.0,.261,p.y));
  xx=fract((xx+flow.x*motion+.077)/1.154)*1.154-.077;
  yy=fract(yy+flow.y*motion);
  xx=xx+p.y*(.24+.72*seed)*z;
  yy=yy-p.y*z*.47;
  alpha=alpha*smoothstep(.0,.082,yy)*(1.0-smoothstep(.49,.72,yy));
 }
 return vec4(xx,yy,radius,alpha);
}
vec2 drift(float k,vec2 uv,vec4 weather,vec4 pose){
 float rain=weather.w*step(18.0,k);
 float slant=.24*rain*(1.-step(.74,hash(k+971.0)));
 vec2 q=uv*pose.z;
 float v=q.y*(1.0+rain*5.2*step(k*.01,2.5)*(1.-step(.74,hash(k+971.0))));
 return vec2(q.x*(1.0-.74*rain*(1.-step(.74,hash(k+971.0))))+slant*v,v);
}
vec3 twinkle(vec2 p,float k,float bright,vec4 tint){
 float r=dot(p,p);
 if(k<.0){
  float aura=1.0/(1.0+19.0*r);
  float spot=1.0/(1.0+220.0*r);
  float caustic=exp(-abs(r-.105)*41.0);
  float streak=1.0/(1.0+3200.0*p.y*p.y+17.0*p.x*p.x);
  return (spot*1.94*vec3(.98,.988,1.0)+tint.xyz*(aura*.46+caustic*.13+streak*.57))*bright*(1.0-smoothstep(.34,.99,r));
 }
 float rim=1.0-smoothstep(.56,1.0,r);
 float halo=rim*(.43+.34*r);
 float glow=1.0/(1.0+12.4*r)*(1.0-smoothstep(.46,1.0,r));
 float wide=step(.74,hash(k+971.0))*step(18.0,k);
 return mix(vec3(.62,.86,1.0),tint.xyz,hash(k+611.0))*bright*mix(glow,halo,wide);
}
`
export function glaze(which:'sky'|'grass'|'awn'|'land'|'lamp'|'grain',wgsl:boolean){
 let src=which==='sky'?air:which==='awn'?awn:which==='grass'?grass:which==='grain'?finish:which==='lamp'?pollen:hair
 src=src.replace('float t=s.w,az=s.z;', 'float t=s.w;float az=s.z;')
 if(!wgsl)return src
 return src.replace(/(float|vec[234]) (\w+)\(([^)]*)\)\s*\{/g,(_,out,name,args)=>'fn '+name+'('+args.replace(/(float|vec[234]) (\w+)/g,'$2:$1')+')->'+out+'{')
  .replace(/(float|vec[234]) (\w+)\s*=/g,'var $2:$1=')
  .replace(/\bfloat\b/g,'f32').replace(/\b(vec[234])\b/g,'$1f')
}
