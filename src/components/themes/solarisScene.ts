import * as THREE from 'three';
import { audioEngine, SPECTRUM_BANDS } from '../../audio/engine';

export interface SolarisSceneOptions {
  getMotion: () => number;
  getGlow: () => number;
  getQuality: () => 'high' | 'balanced';
}

const PLANET_VERT = /* glsl */ `
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorldPos;
void main() {
  vObj = position;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PLANET_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform vec3 uLightDir;
uniform float uBass;
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorldPos;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
        mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
        mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = p * 2.02 + vec3(11.3, 7.1, 4.7);
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 q = normalize(vObj);
  float t = uTime * 0.014;
  float warp = fbm(q * 1.8 + vec3(0.0, t, 0.0));
  vec3 qw = q * 2.6 + vec3(warp * 1.5, 0.0, -warp * 1.1);
  float n = fbm(qw + vec3(t * 0.7, 0.0, 0.0));
  float fine = fbm(q * 9.0 + vec3(3.1, t * 1.4, 1.7));
  float streak = fbm(vec3(q.x * 2.0 + n * 2.2, q.y * 4.6, q.z * 2.0) + vec3(t * 1.1, 0.0, 0.0));
  float land = smoothstep(0.50, 0.66, n + 0.22 * streak);

  vec3 cDark = vec3(0.020, 0.028, 0.048);
  vec3 cMid = vec3(0.165, 0.185, 0.225);
  vec3 cLight = vec3(0.800, 0.775, 0.710);
  vec3 albedo = mix(cDark, cMid, land);
  albedo = mix(albedo, cLight, smoothstep(0.60, 0.90, land * 0.56 + fine * 0.32 + streak * 0.10));

  float clouds = smoothstep(0.52, 0.76, fbm(q * 3.4 + vec3(warp * 2.0, t * 2.0, 0.0)));
  albedo = mix(albedo, vec3(0.90, 0.90, 0.88), clouds * (0.20 + 0.07 * uBass));

  float polar = smoothstep(0.84, 0.99, abs(q.y));
  albedo = mix(albedo, vec3(0.82, 0.84, 0.88), polar * 0.35);

  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  float ndl = dot(N, L);
  float wrap = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = albedo * (0.02 + 0.98 * pow(wrap, 1.7));
  float h = max(dot(N, normalize(L + V)), 0.0);
  col += vec3(0.5, 0.55, 0.65) * pow(h, 26.0) * 0.07;
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.2);
  col += vec3(0.26, 0.44, 0.95) * fres * (0.26 + 0.5 * wrap + 0.2 * uBass);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

const ATMO_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

const ATMO_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uStrength;
varying vec3 vN;
varying vec3 vV;
void main() {
  float rim = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.8);
  gl_FragColor = vec4(uColor * rim * uStrength, rim * uStrength);
}
`;

const BURST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BURST_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSpec;
uniform float uTime;
uniform float uBass;
uniform float uEnergy;
uniform float uGlow;
uniform float uBars;
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 17.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float rot = uTime * 0.03;
  float t = fract((ang + rot) / 6.2831853 + 0.5);
  float cell = t * uBars;
  float idx = floor(cell);
  float frac = fract(cell);
  float v = texture2D(uSpec, vec2((idx + 0.5) / uBars, 0.5)).r;

  float inner = 2.44;
  float len = 0.08 + pow(v, 1.08) * 1.04 + 0.03 * sin(uTime * 2.0 + idx * 1.7);
  float d = abs(frac - 0.5);
  float barMask = 1.0 - smoothstep(0.17, 0.24, d);
  float radial = smoothstep(inner - 0.04, inner + 0.09, r) * (1.0 - smoothstep(inner + len - 0.14, inner + len, r));
  float tip = smoothstep(inner + len - 0.42, inner + len, r);
  float mask = barMask * radial;
  float inten = (0.30 + 0.72 * v) * uGlow;
  vec3 col = mix(vec3(0.84, 0.81, 0.74), vec3(1.0, 0.985, 0.94), tip) * (0.70 + 1.15 * tip);

  float ring = exp(-pow((r - (inner - 0.08)) * 5.2, 2.0)) * 0.46;
  float halo = exp(-max(r - inner, 0.0) * 1.5) * 0.05 * step(inner - 0.1, r);
  vec3 outc = col * mask * inten + vec3(1.0, 0.94, 0.82) * (ring + halo) * (0.5 + 0.55 * uEnergy + 0.25 * uBass) * uGlow;
  gl_FragColor = vec4(outc, 1.0);
  #include <colorspace_fragment>
}
`;

const GLOW_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GLOW_FRAG = /* glsl */ `
precision highp float;
uniform float uEnergy;
uniform float uGlow;
uniform float uBass;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float a = exp(-r * r * 9.0) * 0.28 + exp(-r * r * 24.0) * 0.24;
  vec3 col = vec3(1.0, 0.92, 0.80) * a * (0.42 + 0.65 * uEnergy + 0.25 * uBass) * uGlow;
  gl_FragColor = vec4(col, 1.0);
}
`;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

export class SolarisScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private planet: THREE.Mesh;
  private burst: THREE.Mesh;
  private glowMesh: THREE.Mesh;
  private atmo: THREE.Mesh;
  private stars: THREE.Points;
  private stars2: THREE.Points;
  private specData: Uint8Array;
  private specTex: THREE.DataTexture;
  private opts: SolarisSceneOptions;
  private container: HTMLElement;
  private raf = 0;
  private ro: ResizeObserver;
  private clockStart = performance.now();
  private disposed = false;
  private uniforms: Record<string, THREE.IUniform>[] = [];
  private roHandle: number | null = null;

  constructor(container: HTMLElement, opts: SolarisSceneOptions) {
    this.container = container;
    this.opts = opts;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x020307, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'solaris-canvas';
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 300);
    this.camera.position.set(1.1, 0.8, 11);
    this.scene.add(this.camera);

    const U = (o: Record<string, THREE.IUniform>) => {
      this.uniforms.push(o);
      return o;
    };

    // ---- planet ------------------------------------------------------------
    const planetUniforms = U({
      uTime: { value: 0 },
      uLightDir: { value: new THREE.Vector3(-0.8, 0.42, 0.48).normalize() },
      uBass: { value: 0 },
    });
    const planetMat = new THREE.ShaderMaterial({
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
      uniforms: planetUniforms,
    });
    this.planet = new THREE.Mesh(new THREE.SphereGeometry(2.2, 128, 128), planetMat);
    this.planet.rotation.z = -0.16;
    this.planet.renderOrder = 0;
    this.scene.add(this.planet);

    // ---- atmosphere --------------------------------------------------------
    const atmoMat = new THREE.ShaderMaterial({
      vertexShader: ATMO_VERT,
      fragmentShader: ATMO_FRAG,
      uniforms: U({ uColor: { value: new THREE.Color(0.34, 0.5, 1.0) }, uStrength: { value: 0.85 } }),
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    this.atmo = new THREE.Mesh(new THREE.SphereGeometry(2.33, 96, 96), atmoMat);
    this.atmo.renderOrder = 4;
    this.scene.add(this.atmo);

    // ---- glow --------------------------------------------------------------
    const glowMat = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      uniforms: U({ uEnergy: { value: 0 }, uGlow: { value: 1 }, uBass: { value: 0 } }),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });
    this.glowMesh = new THREE.Mesh(new THREE.PlaneGeometry(12.5, 12.5), glowMat);
    this.glowMesh.renderOrder = 1;
    this.scene.add(this.glowMesh);

    // ---- sunburst ----------------------------------------------------------
    this.specData = new Uint8Array(SPECTRUM_BANDS);
    this.specTex = new THREE.DataTexture(this.specData, SPECTRUM_BANDS, 1, THREE.RedFormat, THREE.UnsignedByteType);
    this.specTex.minFilter = THREE.LinearFilter;
    this.specTex.magFilter = THREE.LinearFilter;
    this.specTex.wrapS = THREE.ClampToEdgeWrapping;
    this.specTex.wrapT = THREE.ClampToEdgeWrapping;
    this.specTex.unpackAlignment = 1;
    this.specTex.needsUpdate = true;

    const burstMat = new THREE.ShaderMaterial({
      vertexShader: BURST_VERT,
      fragmentShader: BURST_FRAG,
      uniforms: U({
        uSpec: { value: this.specTex },
        uTime: { value: 0 },
        uBass: { value: 0 },
        uEnergy: { value: 0 },
        uGlow: { value: 1 },
        uBars: { value: 168 },
      }),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });
    this.burst = new THREE.Mesh(new THREE.PlaneGeometry(17, 17), burstMat);
    this.burst.renderOrder = 2;
    this.scene.add(this.burst);

    // ---- stars -------------------------------------------------------------
    const makeStars = (count: number, rMin: number, rMax: number, size: number, color: number, opacity: number) => {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const r = rMin + Math.random() * (rMax - rMin);
        const th = Math.random() * Math.PI * 2;
        const ph = Math.acos(2 * Math.random() - 1);
        pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
        pos[i * 3 + 1] = r * Math.cos(ph) * 0.7;
        pos[i * 3 + 2] = -Math.abs(r * Math.sin(ph) * Math.sin(th)) - 6;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({
        color,
        size,
        sizeAttenuation: true,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const points = new THREE.Points(geo, mat);
      this.scene.add(points);
      return points;
    };
    this.stars = makeStars(900, 30, 80, 0.26, 0xc9d8ff, 0.85);
    this.stars2 = makeStars(500, 24, 70, 0.16, 0xfff3dc, 0.65);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    this.raf = requestAnimationFrame(this.render);
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w === 0 || h === 0) return;
    const dprCap = this.opts.getQuality() === 'high' ? 1.75 : 1.2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private render = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.render);
    const now = performance.now();
    const elapsed = (now - this.clockStart) / 1000;
    const motion = this.opts.getMotion();
    const glow = this.opts.getGlow();
    const frame = audioEngine.getFrame();

    // spectrum texture
    const spec = frame.spectrum;
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      const v = clamp(Math.pow(spec[i], 0.82) * 1.12, 0, 1);
      this.specData[i] = Math.round(v * 255);
    }
    this.specTex.needsUpdate = true;

    // ---- camera choreography (looping cinematic push-in) ----
    const loop = 36;
    const cyc = ((elapsed * (0.35 + 0.65 * clamp(motion, 0, 1.5))) % loop) / loop;
    const rise = smooth((cyc - 0.03) / 0.2);
    const fall = 1 - smooth((cyc - 0.56) / 0.4);
    const push = rise * fall;
    const driftAmt = 0.3 + 0.7 * clamp(motion, 0, 1.4);
    // on portrait / narrow viewports pull the camera back so the planet fits the width
    const aspectComp = this.camera.aspect < 1.15 ? 1 + (1.15 - this.camera.aspect) * 1.15 : 1;
    const z = lerp(13.0, 9.3, push) * aspectComp - frame.beat * 0.06 * glow;
    const x = lerp(1.65, -1.75, push) * driftAmt + 0.2 * Math.sin(elapsed * 0.19) * driftAmt;
    const y = (lerp(0.85, 0.12, push) + (aspectComp > 1.2 ? 1.0 : 0)) * driftAmt + 0.12 * Math.sin(elapsed * 0.16 + 1.2) * driftAmt;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.camera.aspect < 1.15 ? -0.35 : -1.05, aspectComp > 1.2 ? 0.7 : 0.02, 0);

    // billboards face the camera
    this.glowMesh.quaternion.copy(this.camera.quaternion);
    this.burst.quaternion.copy(this.camera.quaternion);
    this.burst.rotateZ(elapsed * 0.02 * motion);

    // planet spin
    this.planet.rotation.y += 0.0006 * (0.3 + motion) * (1 + frame.bass * 0.6);

    // uniform updates
    const uTime = elapsed;
    const planetU = this.uniforms[0];
    planetU.uTime.value = uTime;
    planetU.uBass.value = frame.bass;
    this.uniforms[1].uStrength.value = (0.62 + 0.5 * frame.bass + 0.25 * frame.energy) * (0.7 + 0.3 * glow);
    const glowU = this.uniforms[2];
    glowU.uEnergy.value = frame.energy;
    glowU.uGlow.value = glow;
    glowU.uBass.value = frame.bass;
    const burstU = this.uniforms[3];
    burstU.uTime.value = uTime;
    burstU.uBass.value = frame.bass;
    burstU.uEnergy.value = frame.energy;
    burstU.uGlow.value = 0.55 + 0.55 * glow;

    // stars twinkle
    (this.stars.material as THREE.PointsMaterial).opacity = 0.7 + 0.25 * frame.treble;
    (this.stars2.material as THREE.PointsMaterial).opacity = 0.5 + 0.3 * frame.mid;
    this.stars.rotation.y = elapsed * 0.006 * motion;
    this.stars2.rotation.y = -elapsed * 0.004 * motion;

    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.roHandle !== null) cancelAnimationFrame(this.roHandle);
    this.ro.disconnect();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    this.specTex.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
