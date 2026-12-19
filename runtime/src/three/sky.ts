/**
 * Sky dome: one full-screen-ish draw with an analytic gradient sky, sun disc + glow, moon,
 * procedural stars and drifting fbm clouds. Rendered at the far plane around the camera, so
 * it never clips and never needs a size. The same material renders the environment map.
 */
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import { GLSL_NOISE } from './glsl';

export interface SkyUniforms {
  [name: string]: { value: unknown };
  uTop: { value: Color };
  uHorizon: { value: Color };
  uBottom: { value: Color };
  uSunDir: { value: Vector3 };
  uSunColor: { value: Color };
  uSunDisc: { value: number };
  uSunGlow: { value: number };
  uMoonDir: { value: Vector3 };
  uMoon: { value: number };
  uStars: { value: number };
  uClouds: { value: number };
  uCloudColor: { value: Color };
  uCloudShade: { value: Color };
  uTime: { value: number };
}

const vertexShader = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const fragmentShader = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunDisc;
uniform float uSunGlow;
uniform vec3 uMoonDir;
uniform float uMoon;
uniform float uStars;
uniform float uClouds;
uniform vec3 uCloudColor;
uniform vec3 uCloudShade;
uniform float uTime;
varying vec3 vDir;
${GLSL_NOISE}

float starLayer(vec3 d, float scale, float density, float seed) {
  vec3 p = d * scale;
  vec3 cell = floor(p);
  vec3 f = fract(p) - 0.5;
  float r = cvHash13(cell + seed);
  if (r < 1.0 - density) return 0.0;
  vec3 off = vec3(cvHash13(cell + seed + 1.3), cvHash13(cell + seed + 2.7), cvHash13(cell + seed + 5.1)) - 0.5;
  float dist = length(f - off * 0.6);
  float tw = 0.65 + 0.35 * sin(uTime * (1.5 + r * 4.0) + r * 60.0);
  return smoothstep(0.16, 0.0, dist) * tw * (0.4 + 0.6 * fract(r * 97.0));
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float up = clamp(h, 0.0, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(up, 0.5));
  col = mix(col, uBottom, smoothstep(0.0, -0.3, h));
  // Bright haze hugging the horizon.
  col += uHorizon * 0.12 * exp(-abs(h) * 14.0);

  float cs = max(dot(d, uSunDir), 0.0);
  float horizonGlow = exp(-abs(h) * 5.0) * pow(cs, 3.0);
  col += uSunColor * (pow(cs, 8.0) * 0.22 + pow(cs, 64.0) * 0.55 + horizonGlow * 0.35) * uSunGlow;

  if (uStars > 0.001) {
    float s = starLayer(d, 140.0, 0.05, 0.0) * 0.8 + starLayer(d, 60.0, 0.035, 11.0) * 1.6;
    // Faint milky band.
    float band = exp(-pow(dot(d, normalize(vec3(0.3, 0.9, -0.5))) * 3.2, 2.0)) * cvFbm(d.xz * 6.0 + d.y * 3.0);
    col += (vec3(s) + vec3(0.55, 0.6, 0.85) * band * 0.12) * uStars * smoothstep(-0.05, 0.25, h);
  }

  if (uMoon > 0.001) {
    float cm = dot(d, normalize(uMoonDir));
    float disc = smoothstep(0.99955, 0.99975, cm);
    float maria = 0.82 + 0.18 * cvNoise(d.xy * 900.0 + d.z * 300.0);
    col += vec3(0.85, 0.9, 1.0) * (disc * 2.4 * maria + pow(max(cm, 0.0), 300.0) * 0.25) * uMoon;
  }

  float disc = smoothstep(0.99955, 0.9998, cs);
  col += uSunColor * disc * uSunDisc * 22.0;

  if (uClouds > 0.001 && h > -0.02) {
    vec2 uv = d.xz / (h + 0.16) * 0.8 + vec2(uTime * 0.006, uTime * 0.002);
    float n = cvFbm(uv * 1.15);
    float n2 = cvFbm(uv * 1.15 + uSunDir.xz * 0.06);
    float cover = mix(0.72, 0.28, uClouds);
    float dens = smoothstep(cover, cover + 0.22, n) * smoothstep(-0.02, 0.18, h);
    float lit = clamp(0.55 + (n - n2) * 6.0, 0.0, 1.0);
    vec3 cc = mix(uCloudShade, uCloudColor, lit);
    cc += uSunColor * pow(cs, 12.0) * 0.6 * (1.0 - dens) * uSunGlow;
    col = mix(col, cc, dens * 0.92);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSkyUniforms(): SkyUniforms {
  return {
    uTop: { value: new Color('#2e3440') },
    uHorizon: { value: new Color('#55606f') },
    uBottom: { value: new Color('#1b1e24') },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uSunColor: { value: new Color('#ffffff') },
    uSunDisc: { value: 0 },
    uSunGlow: { value: 0 },
    uMoonDir: { value: new Vector3(0, 1, 0) },
    uMoon: { value: 0 },
    uStars: { value: 0 },
    uClouds: { value: 0 },
    uCloudColor: { value: new Color('#ffffff') },
    uCloudShade: { value: new Color('#9aa3b0') },
    uTime: { value: 0 },
  };
}

export function createSkyMaterial(uniforms: SkyUniforms): ShaderMaterial {
  return new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
}

/** Dome mesh that follows the camera (set position each frame before rendering). */
export function createSkyDome(material: ShaderMaterial): Mesh {
  const mesh = new Mesh(new SphereGeometry(100, 48, 24), material);
  mesh.name = 'cv:sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.cvNoShadow = true;
  mesh.userData.cvInternal = true;
  return mesh;
}
