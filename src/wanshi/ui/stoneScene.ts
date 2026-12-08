import {
  Color, DirectionalLight, Group, HemisphereLight, LatheGeometry, MathUtils, Mesh,
  MeshStandardMaterial, PerspectiveCamera, Scene, ShaderMaterial, SphereGeometry,
  SRGBColorSpace, TextureLoader, Vector2, Vector3, WebGLRenderer,
} from 'three'
import referenceUrl from '../assets/spirit-stone-reference.png'
import { describeRoot } from './spiritPattern'

const atlasWidth = 1536
const atlasHeight = 1024
const pixelsPerUnit = 385
const stoneCenterX = 380
const stoneCenterY = 430

// Horizontal cross-sections of the silhouette in the left half of the art.
const profile = [
  [25, 268, 268], [28, 230, 320], [42, 205, 370], [66, 180, 425],
  [95, 164, 482], [136, 151, 551], [173, 141, 594], [201, 148, 620],
  [236, 168, 644], [271, 173, 655], [306, 160, 670], [337, 114, 679],
  [384, 92, 686], [444, 85, 691], [501, 75, 688], [558, 78, 679],
  [620, 94, 665], [681, 113, 646], [738, 133, 622], [787, 155, 597],
  [823, 181, 571], [848, 215, 539], [856, 270, 485], [860, 380, 380],
]

function boundsAt(y: number) {
  const rightRow = profile.findIndex(row => row[0] >= y)
  const index = Math.max(0, rightRow - 1)
  const a = profile[index]
  const b = profile[index + 1]
  const t = MathUtils.clamp((y - a[0]) / (b[0] - a[0]), 0, 1)
  return [MathUtils.lerp(a[1], b[1], t), MathUtils.lerp(a[2], b[2], t)]
}

function jadeGeometry() {
  const segments = 112
  const heightSegments = 110
  const geometry = new SphereGeometry(1, segments, heightSegments)
  const positions = geometry.attributes.position
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i)
    const radial = Math.hypot(positions.getX(i), positions.getZ(i))
    const xDirection = radial > .0001 ? positions.getX(i) / radial : 0
    const zDirection = radial > .0001 ? positions.getZ(i) / radial : 0
    const imageY = MathUtils.lerp(25, 860, (1 - y) / 2)
    const [left, right] = boundsAt(imageY)
    const halfWidth = Math.max(0, (right - left) / 2 - 3.5)
    const x = (left + right) / 2 + halfWidth * xDirection
    const z = halfWidth * zDirection * (.79 + .045 * Math.sin(y * 16 + xDirection * 3))
    positions.setXYZ(i, (x - stoneCenterX) / pixelsPerUnit, (stoneCenterY - imageY) / pixelsPerUnit, z / pixelsPerUnit)
  }
  geometry.computeVertexNormals()
  const normals = geometry.attributes.normal
  for (let row = 1; row < heightSegments; row++) {
    const a = row * (segments + 1)
    const b = a + segments
    const average = new Vector3().fromBufferAttribute(normals, a).add(new Vector3().fromBufferAttribute(normals, b)).normalize()
    normals.setXYZ(a, average.x, average.y, average.z)
    normals.setXYZ(b, average.x, average.y, average.z)
  }
  return geometry
}

function jadeMaterial() {
  return new ShaderMaterial({
    uniforms: {
      atlas: { value: null },
      hasAtlas: { value: 0 },
      atlasSize: { value: new Vector2(atlasWidth, atlasHeight) },
      referenceOrigin: { value: new Vector2(stoneCenterX, stoneCenterY) },
      referenceScale: { value: pixelsPerUnit },
      time: { value: 0 },
      fold: { value: 0 },
      awake: { value: 0 },
      paintedVeins: { value: 0 },
      glaze: { value: 0 },
      rootCount: { value: 1 },
      bodies: { value: Array.from({ length: 8 }, () => new Color('#a9ad81')) },
      links: { value: Array.from({ length: 8 }, () => new Color('#a39568')) },
    },
    vertexShader: `
      varying vec3 localPoint, localNormal, normalView, eye;
      void main() {
        localPoint = position;
        localNormal = normal;
        normalView = normalize(normalMatrix * normal);
        vec4 v = modelViewMatrix * vec4(position, 1.);
        eye = -v.xyz;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: `
      uniform sampler2D atlas;
      uniform vec2 atlasSize, referenceOrigin;
      uniform float hasAtlas, referenceScale, time, fold, awake, paintedVeins, glaze, rootCount;
      uniform vec3 links[8], bodies[8];
      varying vec3 localPoint, localNormal, normalView, eye;

      float hash(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      }
      float noise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(
          mix(mix(hash(i), hash(i+vec3(1,0,0)), f.x), mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)), f.x), mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)), f.x), f.y), f.z);
      }
      float mineral(vec3 p) {
        return .53*noise(p) + .28*noise(p*2.13) + .13*noise(p*4.39) + .06*noise(p*12.);
      }
      float rootAxis(float y) {
        return mix(-.54, -.24, (1.-smoothstep(.26, .78, y)))
          - .13 * exp(-pow((y+.22)*3.2, 2.))
          + .74 * (1.-smoothstep(-.98, -.31, y));
      }
      void main() {
        vec3 p = localPoint;
        vec3 N = normalize(normalView);
        vec3 V = normalize(eye);
        vec3 L = normalize(vec3(-.64,.62,.56));
        float face = max(dot(N,V),0.);
        float rim = pow(1.-face, 2.6);
        float lit = max(dot(N,L),0.);
        vec3 q = p + .16 * vec3(noise(5.*p.yzx), noise(6.*p.zxy), noise(5.*p.xyz));
        float field = mineral(q*5.);
        float cloud = smoothstep(.47,.74,field);
        vec3 jade = mix(vec3(.11,.133,.079), vec3(.31,.324,.206), field);
        jade = mix(jade, vec3(.46,.429,.294), cloud*.67);
        jade *= .67 + lit*.43 + rim*.15;
        float spec = .22 * pow(max(dot(N,normalize(L+V)),0.), 25.);
        jade += vec3(1.,.94,.80) * spec * (.58 + .42*noise(p*40.));
        float broken = abs(mineral(q*7.8)-.44);
        jade -= vec3(.047,.048,.028)*(1.-smoothstep(.005,.024,broken));

        vec2 texel = referenceOrigin + vec2(p.x,-p.y)*referenceScale;
        vec2 uv = vec2(texel.x/atlasSize.x, 1.-texel.y/atlasSize.y);
        vec3 five = texture2D(atlas, uv).rgb;
        vec3 single = texture2D(atlas, uv+vec2(.5,0.)).rgb;
        vec3 photo = mix(five, single, fold);
        float neutralPhoto = dot(photo, vec3(.299,.587,.114));
        vec3 quietJade = mix(vec3(neutralPhoto)*vec3(.97,1.0,.79), jade, .64);
        vec3 painted = mix(quietJade, photo, awake);
        float front = smoothstep(.015,.55,normalize(localNormal).z)*hasAtlas;
        vec3 color = mix(jade, painted*(.92+.08*lit) + spec*.17, front);

        // Keep the reference's luminance variation: color runs through the mineral,
        // while pale inclusions and polished highlights still scatter white light.
        float band = clamp((.5 + .56*p.x + .22*p.y + .65*(field-.5))*rootCount-.5, 0., rootCount-1.);
        int lo = int(floor(band));
        vec3 body = mix(bodies[lo], bodies[min(lo+1,7)], smoothstep(.12,.88,fract(band)));
        float luma = max(dot(color,vec3(.2126,.7152,.0722)), .001);
        vec3 dyed = body * pow(luma/.31,.90);
        float milk = smoothstep(.30,.85,luma);
        dyed = mix(dyed, vec3(luma), milk*.77);
        color = mix(color, dyed, glaze*awake);

        float vein = 0.;
        vec3 veinColor = vec3(0.);
        float grain = (noise(vec3(p.y*18.,p.z*7.,.5))-.5)*.085;
        float primary = rootAxis(p.y) + grain + .15*p.z;
        for (int i=0;i<8;i++){
          float k = float(i);
          float scattered = ((k+.5)/rootCount-.5)*1.28 + .115*sin(8.*p.y+k*1.8) + .17*sin(p.z*5.+k);
          float lineX = mix(scattered, primary, fold);
          float distance = abs(p.x-lineX+(noise(vec3(26.*p.y,5.*p.z,k))-.5)*.045);
          float detail = (1.-smoothstep(.0018,.012,distance))*.75 + (1.-smoothstep(.008,.027,distance))*.15;
          float travel = fract(.4 + k*.137 + time*.19);
          float moving = exp(-pow((p.y - mix(-.96,.89,travel))*18.,2.));
          detail *= smoothstep(-1.1,-.82,p.y)*(1.-smoothstep(.82,1.01,p.y));
          float visible = i == 0 ? 1. : mix(step(k+.5,rootCount),0.,fold);
          veinColor += mix(links[i],vec3(1.),moving*.37)*detail*visible;
          vein += detail*visible;
        }
        color = mix(color, color*.57+veinColor*.75, min(1.,vein*.65)*awake*(1.-front*paintedVeins*.91));
        float glintY = mix(-.88,.9, .5 + .5*sin(time*.91));
        float glint = exp(-pow((p.x-primary)*34.,2.)-pow((p.y-glintY)*24.,2.));
        color += mix(links[0],vec3(1.),.27)*glint*awake*(.27+.31*fold);
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }`,
  })
}

function makeStand() {
  const profile = [
    [0, -1.385], [.36, -1.385], [.55, -1.357], [.63, -1.31], [.64, -1.266],
    [.58, -1.22], [.6, -1.168], [.63, -1.132], [.60, -1.101], [.52, -1.083], [0, -1.082],
  ].map(([x,y]) => new Vector2(x,y))
  const base = new LatheGeometry(profile, 80)
  const foot = new SphereGeometry(1, 24, 16)
  const material = new MeshStandardMaterial({ color: '#3a3d2e', roughness: .44, metalness: .12 })
  const group = new Group()
  const platform = new Mesh(base, material)
  platform.scale.z = .78
  group.add(platform)
  for (const angle of [.58, 2.58, 4.70]) {
    const support = new Mesh(foot, material)
    support.position.set(Math.cos(angle)*.43, -1.36, Math.sin(angle)*.32)
    support.scale.set(.22,.095,.16)
    support.rotation.y = -angle
    group.add(support)
  }
  return { group, dispose() { base.dispose(); foot.dispose(); material.dispose() } }
}

export function createStone(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' })
  if (!context) throw new Error('WebGL 2 unavailable')
  const renderer = new WebGLRenderer({ canvas, context, alpha: true })
  renderer.setClearColor(0, 0)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6))

  const scene = new Scene()
  const camera = new PerspectiveCamera(27, 1, .1, 24)
  camera.position.set(0, .17, 5.85)
  camera.lookAt(0, -.17, 0)
  const light = new DirectionalLight('#ffecd1', 2.8)
  light.position.set(-2, 4, 3)
  scene.add(light, new HemisphereLight('#faf1d9', '#3c4130', 2))
  const turntable = new Group()
  scene.add(turntable)

  const geometry = jadeGeometry()
  const material = jadeMaterial()
  const stand = makeStand()
  turntable.add(new Mesh(geometry, material), stand.group)

  let disposed = false
  let lastStill = true
  let elapsed = 0
  let yaw = -.075
  let pitch = .015
  let root = describeRoot('')
  let hasChoice = false
  const colorTarget = new Color()
  const atlas = new TextureLoader().load(referenceUrl, texture => {
    if (disposed) return
    material.uniforms.atlas.value = texture
    material.uniforms.hasAtlas.value = 1
    draw(0, lastStill)
  })
  atlas.colorSpace = SRGBColorSpace
  atlas.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())

  function draw(dt: number, still = false) {
    lastStill = still
    dt = MathUtils.clamp(dt, 0, .05)
    if (!still) elapsed += dt
    const blend = still ? 1 : 1 - Math.exp(-7.5 * dt)
    const uniforms = material.uniforms
    uniforms.time.value = elapsed
    const count = root.pigments.length
    uniforms.rootCount.value = MathUtils.lerp(uniforms.rootCount.value, count, blend)
    uniforms.fold.value = MathUtils.lerp(uniforms.fold.value, hasChoice && count === 1 ? 1 : 0, blend)
    uniforms.awake.value = MathUtils.lerp(uniforms.awake.value, hasChoice ? 1 : 0, blend)
    uniforms.paintedVeins.value = MathUtils.lerp(uniforms.paintedVeins.value, root.fiveElements || count === 1 ? 1 : 0, blend)
    uniforms.glaze.value = MathUtils.lerp(uniforms.glaze.value, root.glaze, blend)
    uniforms.links.value.forEach((ink: Color, index: number) => {
      const pigment = root.pigments[Math.min(index, count - 1)]
      ink.lerp(colorTarget.set(pigment.vein), blend)
      uniforms.bodies.value[index].lerp(colorTarget.set(pigment.body), blend)
    })
    turntable.rotation.set(pitch, yaw, 0)
    renderer.render(scene, camera)
  }

  function rotate(dx: number, dy: number) {
    yaw += dx * .009
    pitch = MathUtils.clamp(pitch + dy * .006, -.39, .39)
  }

  function resize(width: number, height: number) {
    if (!width || !height) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  function select(label: string) {
    hasChoice = Boolean(label.trim())
    root = describeRoot(label)
  }

  function dispose() {
    disposed = true
    stand.dispose()
    geometry.dispose()
    material.dispose()
    atlas.dispose()
    renderer.dispose()
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss()
  }

  return { select, rotate, resize, draw, dispose }
}
