// Authored animation example; not a live model output.
export const scene={label:'潮灯 · 光影演示',params:['a=0:0:1:0.01:亮度'],tracks:['duration=4','clock=on','a:0=0,2=1,4=0:sine','cue=1|灯火初明','cue=2|光照及远，水面渐显'],objects:[
 'rect,0,0,100,80,linear(0;0;0;1;0:#243844;1:#567078),o=$a',
 'path,M 0 45|Q 22 20 40 41|Q 57 18 78 35|Q 90 22 100 35|L 100 60|L 0 60|Z,#304951,o=$a',
 'rect,0,52,100,28,linear(0;0;0;1;0:#46636e;1:#1d333c),o=$a',
 'repeat:9:line,add(4;mul($i;9)),add(55;mul($i;2.4)),add(17;mul($i;9)),add(55;mul($i;2.4)),#bccdc7,w=0.3,o=mul($a;0.3)',
 'circle,34,43,24,material(glow;#f3c683;0.8;0),o=$a',
 'rect,29,33,10,23,material(metal;#b78e58;0.8;30),round=1.4,o=$a',
 'rect,31,36,6,16,#f8d68a,o=$a',
 'path,M 27 33|Q 34 24 41 33|Z,#96754c,o=$a',
 'line,34,36,34,52,#9d753f,o=$a',
 ]};
