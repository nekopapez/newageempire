// Three.js renderer. Reads simulation state (never writes it) and draws blocky
// instanced models, fog of war, projectiles and particles.

import * as THREE from 'three';
import {
  BUILDINGS, FP, RESOURCES, Tile, UNITS, areFriends, type Entity, type GameEvent, type GameMap, type GameState,
} from '@mini/shared';
import { HAT_MODELS, MODELS, shapeOf, type Model, type Part } from './models.ts';

export interface ViewModel {
  state: GameState;
  alpha: number;
  prev: Map<number, [number, number]>;
  me: number;
  fogEnabled: boolean;
  vis: Uint8Array; // 0 unexplored, 1 explored, 2 visible
  selection: Set<number>;
  placing: { kind: string; tx: number; ty: number; ok: boolean } | null;
  hover: number;
}

interface PartMesh {
  part: Part;
  mesh: THREE.InstancedMesh;
  local: THREE.Matrix4;
  count: number;
}

interface KindMesh {
  model: Model;
  parts: PartMesh[];
  capacity: number;
}

interface AnimState {
  yaw: number;
  x: number;
  z: number;
  moving: number; // 0..1 smoothed
  phase: number;
  wheel: number;
  attackAt: number;
  faceX: number;
  faceZ: number;
  seen: number;
}

interface Projectile {
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t0: number;
  dur: number;
  arc: number;
  splash: boolean;
  style: ShotStyle;
}

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; max: number; size: number;
  color: THREE.Color;
  gravity: number;
}

const tmpM = new THREE.Matrix4();
const tmpM2 = new THREE.Matrix4();
const outM = new THREE.Matrix4();
const rotM = new THREE.Matrix4();
const trM = new THREE.Matrix4();
const hatM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const SCAFFOLD = new THREE.Color(0xc8a26a);
const AX = new THREE.Vector3(1, 0, 0);
const AZ = new THREE.Vector3(0, 0, 1);

/** Flyers cruise this high above the ground. */
export const FLY_HEIGHT = 2.4;

/** Height of the tallest hills (looks only). */
const HILL_SCALE = 3.2;

type ShotStyle = 'arrow' | 'bolt' | 'rock' | 'boulder' | 'cannon' | 'fire' | 'laser';
const SHOT: Record<string, ShotStyle> = {
  mortar: 'rock', artillery: 'boulder', aatruck: 'bolt', aatower: 'bolt',
  rocketlauncher: 'fire', battleship: 'cannon', missiletower: 'fire', tank: 'cannon', destroyer: 'cannon',
  jet: 'fire', helicopter: 'fire', torpedoboat: 'fire', bomber: 'rock', stealthjet: 'bolt',
  lasertank: 'laser', lasertower: 'laser',
  bazooka: 'fire', submarine: 'bolt', landmine: 'cannon',
};

const BUILDING_HEIGHT: Record<string, number> = {
  castle: 1.4, tower: 2.1, barracks: 1.4, motorpool: 1.3, factory: 1.6, house: 1.3, storehouse: 1.0,
  dock: 1.0, wall: 1.1, gate: 1.4, tree: 1.5, goldmine: 1.1,
  bigwall: 2.4, lasertower: 2.25, hospital: 1.2, radar: 2.2, refinery: 1.6, lumbermill: 1.2, bunker: 0.7, landmine: 0.1, armory: 1.0, airfield: 1.7, aatower: 1.2, mgnest: 0.85, missiletower: 1.3,
};

export function teamColor(hex: number, variant: 'team' | 'teamDark' | 'teamLight'): THREE.Color {
  const c = new THREE.Color(hex);
  if (variant === 'teamDark') c.multiplyScalar(0.62);
  if (variant === 'teamLight') c.lerp(new THREE.Color(0xffffff), 0.45);
  return c;
}

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly target = new THREE.Vector3();
  dist = 20;
  private map: GameMap;
  private fogData: Uint8Array;
  private fogTex: THREE.DataTexture;
  private fogCur: Float32Array;
  private fogUniform = { value: null as THREE.DataTexture | null };
  private mapSizeUniform = { value: new THREE.Vector2(1, 1) };
  private kinds = new Map<string, KindMesh>();
  private hats: KindMesh[] = [];
  private anim = new Map<number, AnimState>();
  private ring: THREE.InstancedMesh;
  private ghost: THREE.Mesh;
  private ghostEdge: THREE.LineSegments;
  private rally: THREE.Group;
  private projectiles: Projectile[] = [];
  private projPool: THREE.Mesh[] = [];
  private particles: Particle[] = [];
  private particleMesh: THREE.InstancedMesh;
  private markers: Array<{ mesh: THREE.Mesh; t0: number }> = [];
  /** Scorch marks, craters, wrecks and rubble that stay on the ground for a while. */
  private leftovers: Array<{ obj: THREE.Object3D; t0: number; life: number; smoke: number; x: number; z: number; mats: THREE.Material[] }> = [];
  private sun: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  /** Hill height at every tile corner ((w+1) x (h+1)); looks only, the game itself is flat. */
  private hgt!: Float32Array;
  private heightUniform = { value: null as THREE.DataTexture | null };
  private sunDir = new THREE.Vector3(-26, 34, 20);
  private water: THREE.Mesh;
  private time = 0;
  private teamColors: THREE.Color[][] = [];
  readonly container: HTMLElement;
  private quality: 'high' | 'low';
  /** Screen-space anchors for the overlay (health bars, labels). */
  anchors: Array<{ e: Entity; sx: number; sy: number; scale: number; topY: number }> = [];

  constructor(container: HTMLElement, map: GameMap, quality: 'high' | 'low') {
    this.container = container;
    this.map = map;
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: quality === 'high', powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1));
    this.renderer.shadowMap.enabled = quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // filmic tone mapping: softer highlights and more natural colors
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 300);
    this.scene.background = skyTexture();
    // distance haze, like real air
    this.scene.fog = new THREE.Fog(0xc9d8e2, 70, 190);

    // lights: blue sky from above, earthy bounce light from below, warm low sun
    this.hemi = new THREE.HemisphereLight(0xc7dcef, 0x4a4030, 1.25);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffe4bd, 2.8);
    this.sun.position.set(-26, 34, 20);
    if (quality === 'high') {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      const sc = this.sun.shadow.camera;
      sc.left = -30; sc.right = 30; sc.top = 30; sc.bottom = -30; sc.near = 1; sc.far = 120;
      this.sun.shadow.bias = -0.0008;
      this.sun.shadow.normalBias = 0.02;
    }
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // fog of war texture
    this.fogData = new Uint8Array(map.w * map.h * 4).fill(255);
    this.fogCur = new Float32Array(map.w * map.h).fill(0);
    this.fogTex = new THREE.DataTexture(this.fogData, map.w, map.h, THREE.RGBAFormat);
    this.fogTex.magFilter = THREE.LinearFilter;
    this.fogTex.minFilter = THREE.LinearFilter;
    this.fogTex.wrapS = THREE.ClampToEdgeWrapping;
    this.fogTex.wrapT = THREE.ClampToEdgeWrapping;
    this.fogTex.needsUpdate = true;
    this.fogUniform.value = this.fogTex;
    this.mapSizeUniform.value.set(map.w, map.h);

    this.buildHeights();
    this.buildTerrain();
    this.water = this.scene.children[this.scene.children.length - 1] as THREE.Mesh;

    // selection rings
    const ringGeo = new THREE.RingGeometry(0.86, 1, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.ring = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }), 256);
    this.patchFog(this.ring.material as THREE.Material);
    this.ring.frustumCulled = false;
    this.ring.count = 0;
    this.ring.renderOrder = 2;
    this.scene.add(this.ring);

    // placement ghost
    this.ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 1), new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.45, depthWrite: false }));
    this.ghostEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xffffff }));
    this.patchFog(this.ghost.material as THREE.Material);
    this.patchFog(this.ghostEdge.material as THREE.Material);
    this.ghost.visible = false;
    this.ghostEdge.visible = false;
    this.scene.add(this.ghost, this.ghostEdge);

    // rally flag
    this.rally = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 0.05), new THREE.MeshLambertMaterial({ color: 0x5c3a1a }));
    pole.position.y = 0.45;
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.25, 0.03), new THREE.MeshLambertMaterial({ color: 0xffffff }));
    flag.position.set(0.2, 0.75, 0);
    flag.name = 'flag';
    this.patchFog(pole.material as THREE.Material);
    this.patchFog(flag.material as THREE.Material);
    this.rally.add(pole, flag);
    this.rally.visible = false;
    this.scene.add(this.rally);

    // particles
    const pGeo = new THREE.IcosahedronGeometry(0.62, 0);
    this.particleMesh = new THREE.InstancedMesh(pGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), 800);
    this.patchFog(this.particleMesh.material as THREE.Material);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.count = 0;
    this.particleMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(800 * 3), 3);
    this.scene.add(this.particleMesh);

    this.resize();
  }

  setPlayerColors(colors: number[]): void {
    this.teamColors = colors.map((c) => [teamColor(c, 'team'), teamColor(c, 'teamDark'), teamColor(c, 'teamLight')]);
  }

  /**
   * Multiply every fragment by the fog-of-war texture (sampled by world xz),
   * and (unless `displace` is false) lift every vertex by the hill height
   * under it, so units, buildings and effects sit on the hills.
   */
  private patchFog(mat: THREE.Material, displace = true): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogMap = this.fogUniform;
      shader.uniforms.uMapSize = this.mapSizeUniform;
      shader.uniforms.uHeightMap = this.heightUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uMapSize;\nuniform sampler2D uHeightMap;\nvarying vec2 vFogUv;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           vec4 fogWp = vec4(transformed, 1.0);
           #ifdef USE_INSTANCING
             fogWp = instanceMatrix * fogWp;
           #endif
           fogWp = modelMatrix * fogWp;
           vFogUv = fogWp.xz / uMapSize;
           ${displace ? `{
             float hh = texture2D(uHeightMap, (fogWp.xz + 0.5) / (uMapSize + 1.0)).r * ${HILL_SCALE.toFixed(2)};
             mvPosition = viewMatrix * (fogWp + vec4(0.0, hh, 0.0, 0.0));
             gl_Position = projectionMatrix * mvPosition;
           }` : ''}`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uFogMap;\nvarying vec2 vFogUv;')
        .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  gl_FragColor.rgb *= texture2D(uFogMap, vFogUv).r;');
    };
  }

  private buildTerrain(): void {
    const { w, h, tiles } = this.map;
    let land = 0;
    for (let i = 0; i < tiles.length; i++) if (tiles[i] !== Tile.WATER) land++;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.patchFog(mat);
    const mesh = new THREE.InstancedMesh(geo, mat, land);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    let k = 0;
    // natural-looking ground: smooth patches of lush grass, dry grass and dirt
    // instead of a checkerboard (looks only, nothing to do with the simulation)
    const lush = new THREE.Color(0x5a963c);
    const dry = new THREE.Color(0x85994c);
    const dirt = new THREE.Color(0x76603f);
    const sand = new THREE.Color(0xcbb68a);
    const wetShore = new THREE.Color(0xb59f72);
    const field = (x: number, y: number) =>
      Math.sin(x * 0.11 + 1.3) * Math.cos(y * 0.09 - 0.7) * 0.5
      + Math.sin((x + y) * 0.05 + 2.1) * 0.35
      + Math.sin(x * 0.31 - y * 0.27) * 0.15;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = tiles[y * w + x];
        if (t === Tile.WATER) continue;
        // the earth under the ground surface is only needed along the shore,
        // where its sides show; kept well below the surface so its edges
        // never shine through as lines
        let shore = false;
        for (let dy = -1; dy <= 1 && !shore; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || tiles[ny * w + nx] === Tile.WATER) shore = true;
          }
        }
        if (!shore) continue;
        tmpM.makeTranslation(x + 0.5, -0.2 - 0.5, y + 0.5); // just under the water: shallows
        mesh.setMatrixAt(k, tmpM);
        mesh.setColorAt(k, wetShore);
        k++;
      }
    }
    mesh.count = k;
    this.scene.add(mesh);

    // One smooth ground surface over the whole map, painted pixel by pixel:
    // no tile grid, soft blends between grass, dry grass, dirt and sand, and a
    // shoreline that follows smooth curves instead of square tiles.
    {
      const P = this.quality === 'high' ? 8 : 4; // pixels per tile
      const cw = w * P;
      const ch = h * P;
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const g2 = canvas.getContext('2d') as CanvasRenderingContext2D;
      const img = g2.createImageData(cw, ch);
      // bilinear sample of a per-tile value, centered on tiles
      const sample = (fx: number, fy: number, val: (t: number) => number) => {
        const gx = Math.min(w - 1.001, Math.max(0, fx - 0.5));
        const gy = Math.min(h - 1.001, Math.max(0, fy - 0.5));
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const tx = gx - x0;
        const ty = gy - y0;
        const v = (x: number, y: number) => val(tiles[Math.min(h - 1, y) * w + Math.min(w - 1, x)]);
        return (v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx) * (1 - ty) + (v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx) * ty;
      };
      const isLand = (t: number) => (t === Tile.WATER ? 0 : 1);
      const isSand = (t: number) => (t === Tile.SAND ? 1 : t === Tile.WATER ? 1 : 0);
      const isRoad = (t: number) => (t === Tile.ROAD ? 1 : 0);
      const roadCol = new THREE.Color(0x8f8068);
      const c = new THREE.Color();
      let seed = 12345;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let py = 0; py < ch; py++) {
        const fy = (py + 0.5) / P;
        for (let px = 0; px < cw; px++) {
          const fx = (px + 0.5) / P;
          const i = (py * cw + px) * 4;
          const land = sample(fx, fy, isLand);
          if (land < 0.5) {
            img.data[i + 3] = 0;
            continue;
          }
          const f = field(fx, fy) + Math.sin(fx * 0.9 + fy * 0.7) * 0.05;
          c.copy(lush).lerp(dry, Math.min(1, Math.max(0, f * 0.9 + 0.45)));
          if (f > 0.62) c.lerp(dirt, Math.min(1, (f - 0.62) * 3));
          const sandy = Math.min(1, Math.max(0, (sample(fx, fy, isSand) - 0.25) * 1.6));
          if (sandy > 0) c.lerp(sand, sandy);
          // roads: packed dirt and gravel with soft edges
          const roady = Math.min(1, Math.max(0, (sample(fx, fy, isRoad) - 0.3) * 2.5));
          if (roady > 0) c.lerp(roadCol, roady * 0.9);
          // hill shading: slopes facing the light are brighter, the others darker
          const gx = this.hAt(fx + 0.5, fy) - this.hAt(fx - 0.5, fy);
          const gz = this.hAt(fx, fy + 0.5) - this.hAt(fx, fy - 0.5);
          c.multiplyScalar(Math.min(1.35, Math.max(0.6, 1 + (gx * 0.7 - gz * 0.55) * 0.85)));
          // fine grain: grass blades and pebbles
          const grain = (rnd() - 0.5) * 0.06;
          img.data[i] = Math.max(0, Math.min(255, (c.r + grain) * 255));
          img.data[i + 1] = Math.max(0, Math.min(255, (c.g + grain * 1.1) * 255));
          img.data[i + 2] = Math.max(0, Math.min(255, (c.b + grain * 0.6) * 255));
          img.data[i + 3] = 255;
        }
      }
      g2.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.quality === 'high' ? 4 : 1;
      const groundMat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5 });
      this.patchFog(groundMat, false);
      // real hills: one vertex per tile corner, lifted by the hill height
      const pg = new THREE.PlaneGeometry(w, h, w, h);
      const pos = pg.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const cx = Math.round(pos.getX(i) + w / 2);
        const cz = Math.round(h / 2 - pos.getY(i));
        pos.setZ(i, this.hgt[cz * (w + 1) + cx]);
      }
      pg.computeVertexNormals();
      const ground = new THREE.Mesh(pg, groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(w / 2, 0.002, h / 2);
      ground.receiveShadow = true;
      this.scene.add(ground);
    }

    // small rocks, bushes and grass tufts scattered on open ground (looks only)
    {
      const spots: Array<[number, number, number]> = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          if (tiles[y * w + x] !== Tile.GRASS) continue;
          const n = ((x * 2654435761) ^ (y * 40503)) >>> 0;
          if (n % 9 === 0) spots.push([x, y, n]);
        }
      }
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      this.patchFog(mat);
      const deco = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
      deco.frustumCulled = false;
      deco.receiveShadow = true;
      const rock = new THREE.Color(0x8b8680);
      const bush = new THREE.Color(0x3e6127);
      const tuft = new THREE.Color(0x6f8f3a);
      const q = new THREE.Quaternion();
      const sc = new THREE.Vector3();
      const pos = new THREE.Vector3();
      spots.forEach(([x, y, n], i) => {
        const kind = (n >> 4) % 3;
        const ox = ((n >> 8) % 70) / 100 + 0.15;
        const oz = ((n >> 12) % 70) / 100 + 0.15;
        q.setFromAxisAngle(UP, ((n >> 16) % 628) / 100);
        if (kind === 0) sc.set(0.22, 0.12, 0.18);
        else if (kind === 1) sc.set(0.34, 0.24, 0.3);
        else sc.set(0.12, 0.16, 0.12);
        pos.set(x + ox, sc.y / 2, y + oz);
        tmpM.compose(pos, q, sc);
        deco.setMatrixAt(i, tmpM);
        deco.setColorAt(i, kind === 0 ? rock : kind === 1 ? bush : tuft);
      });
      deco.count = spots.length;
      this.scene.add(deco);
    }

    // outer ground so the world does not end in sky
    // land beyond the map edge: always dim, like unexplored ground (no bright strips)
    const outerMat = new THREE.MeshLambertMaterial({ color: 0x1c2a16 });
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(w + 120, h + 120), outerMat);
    outer.rotation.x = -Math.PI / 2;
    outer.position.set(w / 2, -0.9, h / 2); // below the lake bed, so it never covers water
    this.scene.add(outer);

    const bedMat = new THREE.MeshLambertMaterial({ color: 0x1b3346 });
    this.patchFog(bedMat, false);
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(w, h), bedMat);
    bed.rotation.x = -Math.PI / 2;
    bed.position.set(w / 2, -0.7, h / 2);
    this.scene.add(bed);

    const waterMat = new THREE.MeshPhongMaterial({ color: 0x2f6f8c, specular: 0x9fc5d6, shininess: 60, transparent: true, opacity: 0.86 });
    this.patchFog(waterMat, false);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(w, h), waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(w / 2, -0.16, h / 2);
    this.scene.add(water);
  }

  private makeKindMesh(model: Model, capacity: number): KindMesh {
    const parts: PartMesh[] = model.parts.map((part) => {
      const geo = partGeometry(part, this.quality === 'high' ? 14 : 8);
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      this.patchFog(mat);
      const mesh = new THREE.InstancedMesh(geo, mat, capacity);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      mesh.frustumCulled = false;
      mesh.castShadow = this.quality === 'high';
      mesh.receiveShadow = this.quality === 'high';
      mesh.count = 0;
      this.scene.add(mesh);
      const local = new THREE.Matrix4();
      const r = part.r ?? [0, 0, 0];
      local.makeRotationFromEuler(new THREE.Euler(r[0], r[1], r[2]));
      local.setPosition(part.p[0], part.p[1], part.p[2]);
      return { part, mesh, local, count: 0 };
    });
    return { model, parts, capacity };
  }

  private kindMesh(kind: string, needed: number): KindMesh | null {
    let km = this.kinds.get(kind);
    const model = MODELS[kind];
    if (!model) return null;
    if (!km || km.capacity < needed) {
      if (km) for (const p of km.parts) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        p.mesh.dispose();
      }
      let cap = km ? km.capacity : 64;
      while (cap < needed) cap *= 2;
      km = this.makeKindMesh(model, cap);
      this.kinds.set(kind, km);
    }
    return km;
  }

  resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- camera

  updateCamera(): void {
    const { w, h } = this.map;
    this.target.x = Math.max(0, Math.min(w, this.target.x));
    this.target.z = Math.max(0, Math.min(h, this.target.z));
    this.dist = Math.max(7, Math.min(48, this.dist));
    const pitch = 0.95;
    this.camera.position.set(this.target.x, this.target.y + Math.sin(pitch) * this.dist, this.target.z + Math.cos(pitch) * this.dist);
    this.camera.lookAt(this.target);
    this.sun.position.set(this.target.x + this.sunDir.x, this.sunDir.y, this.target.z + this.sunDir.z);
    this.sun.target.position.copy(this.target);
  }

  lookAtTile(x: number, z: number): void {
    this.target.set(x, 0, z);
    this.updateCamera();
  }

  /** Ground point (world units) under a screen pixel. */
  groundAt(sx: number, sy: number, planeY = 0): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((sx - rect.left) / rect.width) * 2 - 1, -((sy - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const out = new THREE.Vector3();
    // the hills are drawn lifted: step toward the real ground under the ray
    let lift = 0;
    for (let i = 0; i < 4; i++) {
      const plane = new THREE.Plane(UP, -(planeY + lift));
      if (!ray.ray.intersectPlane(plane, out)) return null;
      lift = this.hAt(out.x, out.z);
    }
    out.y -= lift; // report the point in flat game space
    return out;
  }

  /** Hill height under a world point (bilinear between tile corners). */
  hAt(x: number, z: number): number {
    const w = this.map.w;
    const h = this.map.h;
    const gx = Math.min(w - 0.001, Math.max(0, x));
    const gz = Math.min(h - 0.001, Math.max(0, z));
    const x0 = Math.floor(gx);
    const z0 = Math.floor(gz);
    const tx = gx - x0;
    const tz = gz - z0;
    const W = w + 1;
    const a = this.hgt[z0 * W + x0];
    const b = this.hgt[z0 * W + x0 + 1];
    const c = this.hgt[(z0 + 1) * W + x0];
    const d = this.hgt[(z0 + 1) * W + x0 + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  }

  /** Gentle rolling hills, flat near water and at the map edges. */
  private buildHeights(): void {
    const { w, h, tiles } = this.map;
    // distance (in tiles) from every tile to the nearest water
    const dist = new Float32Array(w * h).fill(1e9);
    const queue: number[] = [];
    for (let i = 0; i < tiles.length; i++) if (tiles[i] === Tile.WATER) { dist[i] = 0; queue.push(i); }
    for (let qi = 0; qi < queue.length; qi++) {
      const i = queue[qi];
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (dist[j] > dist[i] + 1) { dist[j] = dist[i] + 1; queue.push(j); }
      }
    }
    const smooth = (a: number, b: number, v: number) => {
      const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const W = w + 1;
    this.hgt = new Float32Array(W * (h + 1));
    const tex = new Uint8Array(W * (h + 1) * 4);
    for (let y = 0; y <= h; y++) {
      for (let x = 0; x <= w; x++) {
        const n = 0.5 + 0.5 * (0.55 * Math.sin(x * 0.07 + 1.1) * Math.cos(y * 0.06 + 0.4) + 0.3 * Math.sin((x - y) * 0.045 + 2) + 0.15 * Math.sin(x * 0.17 + y * 0.13));
        let dw = 1e9;
        for (const [ox, oy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
          const tx = x + ox;
          const ty = y + oy;
          if (tx >= 0 && ty >= 0 && tx < w && ty < h) dw = Math.min(dw, dist[ty * w + tx]);
        }
        const edge = smooth(0, 6, Math.min(x, y, w - x, h - y));
        const v = Math.pow(Math.min(1, Math.max(0, n)), 1.5) * smooth(1, 11, dw) * edge;
        this.hgt[y * W + x] = v * HILL_SCALE;
        tex[(y * W + x) * 4] = Math.round(v * 255);
        tex[(y * W + x) * 4 + 3] = 255;
      }
    }
    const dt = new THREE.DataTexture(tex, W, h + 1, THREE.RGBAFormat);
    dt.magFilter = THREE.LinearFilter;
    dt.minFilter = THREE.LinearFilter;
    dt.needsUpdate = true;
    this.heightUniform.value = dt;
  }

  project(x: number, y: number, z: number): { x: number; y: number; on: boolean } {
    tmpV.set(x, y, z).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + ((tmpV.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - tmpV.y) / 2) * rect.height,
      on: tmpV.z < 1 && Math.abs(tmpV.x) < 1.1 && Math.abs(tmpV.y) < 1.1,
    };
  }

  /** Find the entity under a screen point: units by screen distance, then tall static footprints. */
  pick(s: GameState, sx: number, sy: number, vm: ViewModel): Entity | null {
    let best: Entity | null = null;
    let bestD = 1e9;
    for (const a of this.anchors) {
      const e = a.e;
      if (e.size > 0) continue;
      const r = 26 * a.scale + 6;
      const d = Math.hypot(a.sx - sx, a.sy - sy);
      if (d < r && d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (best) return best;
    for (const py of [2.4, 1.8, 1.2, 0.6, 0.05]) {
      const g = this.groundAt(sx, sy, py);
      if (!g) continue;
      const tx = Math.floor(g.x);
      const ty = Math.floor(g.z);
      if (tx < 0 || ty < 0 || tx >= s.map.w || ty >= s.map.h) continue;
      const id = s.occ[ty * s.map.w + tx];
      if (!id) continue;
      const e = s.byId.get(id);
      if (!e) continue;
      const hgt = (BUILDING_HEIGHT[e.kind] ?? 1) * (e.done ? 1 : 0.4);
      if (hgt + 0.1 < py) continue;
      if (vm.fogEnabled && vm.vis[ty * s.map.w + tx] === 0) continue;
      return e;
    }
    return null;
  }

  // ---------------------------------------------------------------- effects

  marker(x: number, z: number, color: number): void {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.42, 20), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
    this.patchFog(m.material as THREE.Material);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.04, z);
    this.scene.add(m);
    this.markers.push({ mesh: m, t0: this.time });
  }

  burst(x: number, y: number, z: number, n: number, color: THREE.Color | number, speed: number, size: number, life = 0.8, gravity = 9): void {
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    for (let i = 0; i < n && this.particles.length < 800; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.8);
      this.particles.push({
        x, y, z,
        vx: Math.cos(a) * sp, vy: speed * (0.6 + Math.random()), vz: Math.sin(a) * sp,
        life: life * (0.6 + Math.random() * 0.6), max: life, size: size * (0.6 + Math.random() * 0.8),
        color: c.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.15), gravity,
      });
    }
  }

  onEvents(s: GameState, events: GameEvent[], vm: ViewModel): void {
    const w = s.map.w;
    const seen = (x: number, y: number) => !vm.fogEnabled || vm.vis[Math.floor(y / FP) * w + Math.floor(x / FP)] === 2;
    for (const ev of events) {
      if (ev.e === 'heal') {
        // little green sparkles on healed units (only some of them, to keep it light)
        if (seen(ev.x, ev.y) && (ev.id + Math.floor(this.time)) % 2 === 0) this.burst(ev.x / FP, 1.0, ev.y / FP, 3, 0x4ade80, 0.8, 0.07, 0.6, -1.5);
        continue;
      }
      if (ev.e === 'attack') {
        const st = this.anim.get(ev.from);
        if (st) {
          st.attackAt = this.time;
          st.faceX = ev.tx / FP;
          st.faceZ = ev.ty / FP;
        }
        if (!seen(ev.x, ev.y) && !seen(ev.tx, ev.ty)) continue;
        const fromAir = !!UNITS[ev.kind]?.air;
        const target = s.byId.get(ev.to);
        const toAir = !!(target && UNITS[target.kind]?.air);
        if (ev.ranged) {
          const style: ShotStyle = SHOT[ev.kind] ?? 'arrow';
          const lob = style === 'rock' || style === 'boulder';
          const startY = fromAir ? FLY_HEIGHT + 0.5 : ev.kind in BUILDINGS ? (BUILDING_HEIGHT[ev.kind] ?? 1.8) : lob ? 0.9 : 0.6;
          const from = new THREE.Vector3(ev.x / FP, startY, ev.y / FP);
          const to = new THREE.Vector3(ev.tx / FP, toAir ? FLY_HEIGHT + 0.4 : 0.4, ev.ty / FP);
          const dist = from.distanceTo(to);
          let mesh = this.projPool.pop();
          if (!mesh) {
            mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }));
            this.patchFog(mesh.material as THREE.Material);
          }
          const mat = mesh.material as THREE.MeshLambertMaterial;
          mat.emissive.set(0x000000);
          let speed = 14;
          let arc = dist * 0.08;
          switch (style) {
            case 'rock': mesh.scale.set(0.14, 0.14, 0.26); mat.color.set(0x3f6212); speed = 7; arc = dist * 0.35; break;
            case 'boulder': mesh.scale.set(0.2, 0.2, 0.4); mat.color.set(0x365314); speed = 7; arc = dist * 0.4; break;
            case 'bolt': mesh.scale.set(0.08, 0.08, 0.5); mat.color.set(0xe5e7eb); mat.emissive.set(0x7dd3fc); speed = 22; arc = dist * 0.03; break;
            case 'cannon': mesh.scale.set(0.17, 0.17, 0.17); mat.color.set(0x111827); speed = 13; arc = dist * 0.12; break;
            case 'fire': mesh.scale.set(0.24, 0.24, 0.24); mat.color.set(0xf97316); mat.emissive.set(0xc2410c); speed = 11; arc = dist * 0.04; break;
            case 'laser': mesh.scale.set(0.14, 0.14, dist); mat.color.set(0xfb7185); mat.emissive.set(0xe11d48); arc = 0; break;
            default: mesh.scale.set(0.04, 0.04, 0.5); mat.color.set(0xfde047); mat.emissive.set(0xca8a04); speed = 30; arc = 0; // bullet tracer
          }
          mesh.position.copy(from);
          this.scene.add(mesh);
          if (style === 'cannon') this.burst(from.x, from.y, from.z, 6, 0xd6d3d1, 0.8, 0.18, 0.7, -0.5);
          if (style !== 'laser' && style !== 'rock' && style !== 'boulder') this.burst(from.x, from.y, from.z, 2, 0xfff1a8, 0.6, 0.09, 0.09, 0); // muzzle flash
          this.projectiles.push({ mesh, from, to, t0: this.time, dur: style === 'laser' ? 0.35 : Math.max(0.12, dist / speed), arc, splash: lob || style === 'cannon' || style === 'fire', style });
        } else {
          this.burst(ev.tx / FP, toAir ? FLY_HEIGHT + 0.5 : 0.5, ev.ty / FP, 3, 0xfff7c2, 1.5, 0.06, 0.3, 4);
        }
      } else if (ev.e === 'death') {
        if (!seen(ev.x, ev.y)) continue;
        const x = ev.x / FP;
        const z = ev.y / FP;
        if (ev.building) {
          this.burst(x, 0.8, z, 40, 0x9ca3af, 3.5, 0.22, 1.4);
          this.burst(x, 0.8, z, 16, 0x8b5a2b, 3, 0.16, 1.2);
          this.burst(x, 0.5, z, 14, 0xd6d3d1, 0.7, 0.4, 2.2, -0.8);
          this.burst(x, 0.8, z, 12, 0xf97316, 1.6, 0.2, 0.7, -1);
          this.burst(x, 1.0, z, 18, 0x292524, 0.6, 0.45, 3.0, -0.7);
          const bsz = BUILDINGS[ev.kind]?.size ?? 1;
          if (!BUILDINGS[ev.kind]?.walkable) this.rubble(x, z, bsz);
          this.scorch(x, z, 0.5 + bsz * 0.45, bsz > 1);
        } else if (ev.kind in RESOURCES) {
          this.burst(x, 0.8, z, 8, 0x22a447, 1.5, 0.12, 0.8);
        } else if (UNITS[ev.kind]?.air && ev.owner >= 0) {
          this.burst(x, FLY_HEIGHT, z, 24, this.teamColors[ev.owner]?.[0] ?? 0xffffff, 2.5, 0.16, 1.6);
          this.burst(x, FLY_HEIGHT, z, 10, 0x9ca3af, 0.6, 0.35, 1.8, -0.4);
          if (s.map.tiles[Math.floor(ev.y / FP) * w + Math.floor(ev.x / FP)] !== Tile.WATER) {
            this.wreck(x, z, (UNITS[ev.kind]?.radius ?? 400) / FP, ev.id);
            this.scorch(x, z, 0.8);
          }
        } else if (ev.owner >= 0) {
          this.burst(x, 0.5, z, 10, this.teamColors[ev.owner]?.[0] ?? 0xffffff, 2.2, 0.1, 0.9);
          const vd = UNITS[ev.kind];
          if (vd && !['worker', 'infantry', 'sniper'].includes(vd.armor)) {
            // vehicles and boats: a fireball and black smoke
            this.burst(x, 0.5, z, 10, 0xf97316, 2, 0.18, 0.6, -1);
            this.burst(x, 0.6, z, 10, 0x292524, 0.5, 0.35, 2.2, -0.8);
            if (!vd.naval) {
              this.wreck(x, z, vd.radius / FP, ev.id);
              this.scorch(x, z, 0.7);
            }
          }
        }
      } else if (ev.e === 'built') {
        const b = s.byId.get(ev.id);
        if (b && seen(b.x, b.y)) this.burst(b.x / FP, 0.2, b.y / FP, 18, 0xe7d8b5, 1.2, 0.25, 1.1, -0.5);
      } else if (ev.e === 'levelup') {
        const c = s.byId.get(s.players[ev.owner].castleId);
        if (c && seen(c.x, c.y)) this.burst(c.x / FP, 2.0, c.y / FP, 40, 0xfacc15, 2.5, 0.12, 1.6, 1);
      } else if (ev.e === 'trained') {
        const u = s.byId.get(ev.id);
        if (u && seen(u.x, u.y)) this.burst(u.x / FP, 0.3, u.y / FP, 8, 0xffffff, 1, 0.08, 0.6, 1);
      }
    }
  }

  // ---------------------------------------------------------------- frame

  render(vm: ViewModel, dt: number): void {
    this.time += dt;
    const s = vm.state;
    const w = s.map.w;
    this.updateFog(vm, dt);

    // count per kind for capacity
    const counts = new Map<string, number>();
    for (const e of s.entities) if (!e.inside) counts.set(modelKey(e), (counts.get(modelKey(e)) ?? 0) + 1);
    for (const km of this.kinds.values()) for (const p of km.parts) p.count = 0;
    for (const km of this.hats) for (const p of km.parts) p.count = 0;
    if (this.hats.length === 0) {
      this.hats = HAT_MODELS.map((parts) => this.makeKindMesh({ parts }, 256));
    }

    this.anchors = [];
    let rings = 0;
    const alpha = vm.alpha;
    const friendOf = (owner: number) => vm.me >= 0 && areFriends(s, owner, vm.me);

    for (const e of s.entities) {
      if (e.inside) continue;
      const ud = UNITS[e.kind];
      const tile = Math.floor(e.y / FP) * w + Math.floor(e.x / FP);
      const v = vm.fogEnabled ? vm.vis[tile] : 2;
      const friendly = e.owner >= 0 && friendOf(e.owner);
      if (!friendly && BUILDINGS[e.kind]?.hidden && vm.me >= 0) continue; // enemy landmines stay invisible
      if (vm.fogEnabled && !friendly) {
        if (ud && v < 2) continue;
        if (!ud && v === 0) continue;
      }
      const km = this.kindMesh(modelKey(e), counts.get(modelKey(e)) ?? 1);
      if (!km) continue;

      // position (interpolated for units)
      let x = e.x / FP;
      let z = e.y / FP;
      const pv = vm.prev.get(e.id);
      if (ud && pv) {
        x = (pv[0] + (e.x - pv[0]) * alpha) / FP;
        z = (pv[1] + (e.y - pv[1]) * alpha) / FP;
      }
      let st = this.anim.get(e.id);
      if (!st) {
        st = { yaw: ((e.id * 2.39996) % (Math.PI * 2)), x, z, moving: 0, phase: 0, wheel: 0, attackAt: -10, faceX: x, faceZ: z, seen: this.time };
        if (e.size > 0) st.yaw = e.kind in RESOURCES ? (e.id % 4) * (Math.PI / 2) : 0;
        this.anim.set(e.id, st);
      }
      st.seen = this.time;
      const dx = x - st.x;
      const dz = z - st.z;
      const moved = Math.hypot(dx, dz);
      st.x = x;
      st.z = z;
      if (ud) {
        const speedNow = dt > 0 ? moved / dt : 0;
        st.moving += ((speedNow > 0.3 ? 1 : 0) - st.moving) * Math.min(1, dt * 10);
        st.phase += moved * 9;
        st.wheel += moved * 3;
        let wantYaw: number | null = null;
        if (moved > 0.002) wantYaw = Math.atan2(dx, dz);
        if (this.time - st.attackAt < 0.6) wantYaw = Math.atan2(st.faceX - x, st.faceZ - z);
        if (wantYaw !== null) {
          let d = wantYaw - st.yaw;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          st.yaw += d * Math.min(1, dt * 12);
        }
      }

      let y = 0;
      if (ud?.naval) y = (e.kind === 'submarine' ? -0.3 : -0.08) + Math.sin(this.time * 2 + e.id) * 0.03;
      else if (ud?.air) y = FLY_HEIGHT + Math.sin(this.time * 2.2 + e.id) * 0.12;
      else if (ud) y = Math.abs(Math.sin(st.phase)) * 0.04 * st.moving;
      let sy = 1;
      let scale = km.model.scale ?? 1;
      const bd = BUILDINGS[e.kind];
      if (bd && !e.done) sy = 0.2 + 0.8 * (e.progress / bd.buildTime);
      if (e.kind === 'tree') scale = 0.75 + ((e.id * 7) % 7) * 0.09;
      if (e.kind === 'goldmine') scale = 0.55 + 0.45 * (e.amount / RESOURCES.goldmine.amount);

      tmpQ.setFromAxisAngle(UP, st.yaw);
      tmpS.set(scale, scale * sy, scale);
      tmpV.set(x, y, z);
      tmpM.compose(tmpV, tmpQ, tmpS);

      const ownerLevel = e.owner >= 0 ? s.players[e.owner].level : 1;
      const working = (e.order === 3 || e.order === 5) && e.path.length <= e.pathIdx;
      const attackP = (this.time - st.attackAt) / 0.35;
      const cols = e.owner >= 0 ? this.teamColors[e.owner] : undefined;

      for (const pm of km.parts) {
        const part = pm.part;
        if (bd && part.minLevel && ownerLevel < part.minLevel) continue;
        if (bd && part.maxLevel && ownerLevel > part.maxLevel) continue;
        if (pm.count >= km.capacity) continue;
        let local = pm.local;
        if (part.a) {
          let ang = 0;
          let axis = AX;
          const sw = Math.sin(st.phase) * st.moving;
          switch (part.a) {
            case 'legL': ang = sw * 0.7; break;
            case 'legR': ang = -sw * 0.7; break;
            case 'horseL': ang = Math.sin(st.phase * 1.4) * 0.6 * st.moving; break;
            case 'horseR': ang = -Math.sin(st.phase * 1.4) * 0.6 * st.moving; break;
            case 'armL': ang = -sw * 0.4; break;
            case 'arm':
              if (attackP < 1) ang = -1.5 * Math.sin(attackP * Math.PI);
              else if (working) ang = -Math.abs(Math.sin(this.time * 7 + e.id)) * 1.2;
              else ang = sw * 0.4;
              break;
            case 'wheel': ang = st.wheel; break;
            case 'flag': ang = Math.sin(this.time * 3 + e.id) * 0.3; axis = UP; break;
            case 'rotor': ang = (this.time * 26 + e.id) % (Math.PI * 2); axis = UP; break;
            case 'tailrotor': ang = (this.time * 30 + e.id) % (Math.PI * 2); break;
            case 'wingL': ang = 0.15 + Math.sin(this.time * (ud?.kind === 'jet' ? 4 : 7) + e.id) * 0.55; axis = AZ; break;
            case 'wingR': ang = -0.15 - Math.sin(this.time * (ud?.kind === 'jet' ? 4 : 7) + e.id) * 0.55; axis = AZ; break;
            case 'recoil': ang = attackP < 1 ? -0.3 * (1 - attackP) : 0; break;
            case 'throw': ang = attackP < 1 ? 1.3 * Math.sin(Math.min(1, attackP * 2.5) * Math.PI * 0.5) * (1 - attackP * 0.5) : 0; break;
          }
          if (ang !== 0) {
            const pv3 = part.pivot ?? [0, 0, 0];
            tmpM2.makeTranslation(-pv3[0], -pv3[1], -pv3[2]).premultiply(rotM.makeRotationAxis(axis, ang)).premultiply(trM.makeTranslation(pv3[0], pv3[1], pv3[2]));
            local = tmpM2.multiply(pm.local);
          }
        }
        pm.mesh.setMatrixAt(pm.count, outM.multiplyMatrices(tmpM, local));
        if (typeof part.c === 'number') tmpC.setHex(part.c);
        else if (cols) tmpC.copy(part.c === 'team' ? cols[0] : part.c === 'teamDark' ? cols[1] : cols[2]);
        else tmpC.setHex(0xbbbbbb);
        if (bd && !e.done) tmpC.lerp(SCAFFOLD, 0.55);
        pm.mesh.setColorAt(pm.count, tmpC);
        pm.count++;
      }

      // hat
      if (ud && km.model.headTop && e.owner >= 0) {
        const hat = s.players[e.owner].hat;
        const hm = this.hats[hat];
        if (hm && hm.parts.length > 0) {
          const ht = km.model.headTop;
          for (const pm of hm.parts) {
            if (pm.count >= hm.capacity) continue;
            hatM.makeTranslation(ht[0], ht[1], ht[2]).multiply(pm.local);
            pm.mesh.setMatrixAt(pm.count, outM.multiplyMatrices(tmpM, hatM));
            tmpC.setHex(pm.part.c as number);
            pm.mesh.setColorAt(pm.count, tmpC);
            pm.count++;
          }
        }
      }

      // overlay anchor and selection ring
      const topY = ud
        ? ud.air ? y + 1.1 * scale : ud.naval ? 1.3 : e.kind === 'jeep' ? 1.55 : ud.armor === 'siege' ? 0.95 : 1.12
        : (BUILDING_HEIGHT[e.kind] ?? 1) * sy + 0.3;
      const lift = this.hAt(x, z);
      const pr = this.project(x, topY + lift, z);
      if (pr.on) {
        const ground = this.project(x, lift, z);
        const scale2 = Math.max(0.35, Math.min(2.2, 18 / this.dist));
        if (ud?.air) {
          const body = this.project(x, y + 0.4 * scale + lift, z);
          this.anchors.push({ e, sx: body.x, sy: body.y, scale: scale2 * 1.4, topY: pr.y });
        } else {
          this.anchors.push({ e, sx: ud ? ground.x * 0.5 + pr.x * 0.5 : pr.x, sy: ud ? (ground.y + pr.y) / 2 : pr.y, scale: scale2, topY: pr.y });
        }
      }
      // damaged buildings and vehicles smoke, badly damaged ones burn
      if (e.owner >= 0 && e.hp < e.maxHp * 0.6 && (!vm.fogEnabled || v === 2) && (bd ? e.done : ud && !ud.air && !['worker', 'infantry', 'sniper'].includes(ud.armor))) {
        const hurt = 1 - e.hp / e.maxHp;
        const top = bd ? (BUILDING_HEIGHT[e.kind] ?? 1) * 0.8 : 0.6;
        if (Math.random() < dt * 9 * hurt) this.burst(x + (Math.random() - 0.5) * e.size * 0.6, top, z + (Math.random() - 0.5) * e.size * 0.6, 1, 0x3f3f46, 0.25, 0.22 + Math.random() * 0.15, 2.2, -0.9);
        if (hurt > 0.65 && Math.random() < dt * 10) this.burst(x + (Math.random() - 0.5) * e.size * 0.5, top * 0.8, z + (Math.random() - 0.5) * e.size * 0.5, 1, Math.random() < 0.5 ? 0xf97316 : 0xfacc15, 0.4, 0.14, 0.45, -2);
      }
      if ((vm.selection.has(e.id) || vm.hover === e.id) && rings < 256) {
        const r = ud ? ud.radius / FP + 0.15 : e.size * 0.62 + 0.1;
        tmpM2.compose(tmpV.set(x, (ud?.naval ? -0.12 : 0.03), z), tmpQ.identity(), tmpS.set(r, 1, r));
        this.ring.setMatrixAt(rings, tmpM2);
        const own = e.owner === vm.me;
        const col = own ? 0x4ade80 : e.owner < 0 ? 0xfacc15 : friendly ? 0x60a5fa : 0xf87171;
        tmpC.setHex(vm.selection.has(e.id) ? col : 0xffffff);
        this.ring.setColorAt(rings, tmpC);
        rings++;
      }
    }

    for (const km of [...this.kinds.values(), ...this.hats]) {
      for (const pm of km.parts) {
        pm.mesh.count = pm.count;
        pm.mesh.instanceMatrix.needsUpdate = true;
        if (pm.mesh.instanceColor) pm.mesh.instanceColor.needsUpdate = true;
      }
    }
    this.ring.count = rings;
    this.ring.instanceMatrix.needsUpdate = true;
    if (this.ring.instanceColor) this.ring.instanceColor.needsUpdate = true;

    // forget animation state of entities gone for a while
    if (Math.floor(this.time) !== Math.floor(this.time - dt)) {
      for (const [id, st] of this.anim) if (this.time - st.seen > 3) this.anim.delete(id);
    }

    this.updateDaylight();
    this.updateGhost(vm);
    this.updateRally(vm);
    this.updateEffects(dt);
    const wm = this.water.material as THREE.MeshPhongMaterial;
    wm.opacity = 0.84 + Math.sin(this.time * 1.5) * 0.03;
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * A slow day: morning, bright noon, golden evening, blue dusk, then morning
   * again (every 8 minutes). It never gets too dark to play.
   */
  private updateDaylight(): void {
    const t = (this.time / 480 + 0.15) % 1; // 0 = dawn
    const sunUp = Math.sin(t * Math.PI * 2 * 0.5 + 0.0); // 0 → 1 → 0 over the day half
    const day = Math.max(0, Math.sin(Math.min(1, t / 0.75) * Math.PI)); // 0 at dawn/dusk, 1 at noon
    const dusk = t > 0.75 ? Math.sin(((t - 0.75) / 0.25) * Math.PI) : 0; // the blue hour
    void sunUp;
    // the sun sweeps across the sky and gets lower (longer shadows) in the morning and evening
    const az = -0.9 + t * 1.8;
    const elev = 14 + 30 * day;
    this.sunDir.set(Math.sin(az) * 34, elev, Math.cos(az) * 26);
    const warm = new THREE.Color(0xffb36b);
    const noon = new THREE.Color(0xfff2d8);
    const blue = new THREE.Color(0x9fb4e6);
    this.sun.color.copy(warm).lerp(noon, day).lerp(blue, dusk);
    this.sun.intensity = 1.6 + 1.3 * day - 0.5 * dusk;
    this.hemi.intensity = 1.0 + 0.3 * day - 0.15 * dusk;
    this.hemi.color.set(0xc7dcef).lerp(new THREE.Color(0xffd2a8), (1 - day) * (1 - dusk) * 0.5).lerp(new THREE.Color(0x7d8fc4), dusk * 0.6);
    this.scene.backgroundIntensity = 0.75 + 0.25 * day - 0.2 * dusk;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set(0xc9d8e2).lerp(new THREE.Color(0xe8c39a), (1 - day) * (1 - dusk) * 0.6).lerp(new THREE.Color(0x5d6b8f), dusk * 0.7);
    this.updateCamera();
  }

  private updateFog(vm: ViewModel, dt: number): void {
    const n = this.fogCur.length;
    let changed = false;
    const k = Math.min(1, dt * 6);
    for (let i = 0; i < n; i++) {
      const target = !vm.fogEnabled ? 1 : vm.vis[i] === 2 ? 1 : vm.vis[i] === 1 ? 0.52 : 0.1;
      const cur = this.fogCur[i];
      if (cur !== target) {
        const nv = Math.abs(target - cur) < 0.01 ? target : cur + (target - cur) * k;
        this.fogCur[i] = nv;
        this.fogData[i * 4] = Math.round(nv * 255);
        changed = true;
      }
    }
    if (changed) this.fogTex.needsUpdate = true;
  }

  private updateGhost(vm: ViewModel): void {
    const p = vm.placing;
    if (!p) {
      this.ghost.visible = false;
      this.ghostEdge.visible = false;
      return;
    }
    const size = BUILDINGS[p.kind]?.size ?? 1;
    const h = BUILDING_HEIGHT[p.kind] ?? 1;
    this.ghost.visible = true;
    this.ghostEdge.visible = true;
    this.ghost.scale.set(size, h / 0.3, size);
    this.ghost.position.set(p.tx + size / 2, h / 2, p.ty + size / 2);
    this.ghostEdge.scale.set(size, h, size);
    this.ghostEdge.position.copy(this.ghost.position);
    (this.ghost.material as THREE.MeshBasicMaterial).color.set(p.ok ? 0x22c55e : 0xef4444);
  }

  private updateRally(vm: ViewModel): void {
    this.rally.visible = false;
    if (vm.selection.size !== 1) return;
    const id = [...vm.selection][0];
    const b = vm.state.byId.get(id);
    if (!b || b.owner !== vm.me || b.rallyX < 0 || !(b.kind in BUILDINGS)) return;
    this.rally.visible = true;
    this.rally.position.set(b.rallyX / FP, 0, b.rallyY / FP);
    const flag = this.rally.getObjectByName('flag') as THREE.Mesh;
    (flag.material as THREE.MeshLambertMaterial).color.copy(this.teamColors[vm.me]?.[0] ?? new THREE.Color(0xffffff));
    flag.rotation.y = Math.sin(this.time * 3) * 0.3;
  }

  private addLeftover(obj: THREE.Object3D, mats: THREE.Material[], life: number, smoke: number, x: number, z: number): void {
    for (const m of mats) {
      m.transparent = true;
      m.userData.base = (m as THREE.MeshLambertMaterial).opacity;
      this.patchFog(m);
    }
    this.scene.add(obj);
    this.leftovers.push({ obj, t0: this.time, life, smoke, x, z, mats });
    // keep it light: drop the oldest when there are too many
    while (this.leftovers.length > 140) {
      const old = this.leftovers.shift();
      if (old) this.scene.remove(old.obj);
    }
  }

  /** A dark scorch mark on the ground; a crater adds a ring of thrown-up dirt. */
  private scorch(x: number, z: number, r: number, crater = false): void {
    const g = new THREE.Group();
    const mats: THREE.Material[] = [];
    const add = (radius: number, color: number, opacity: number, y: number) => {
      const m = new THREE.MeshBasicMaterial({ color, opacity, depthWrite: false });
      mats.push(m);
      const c = new THREE.Mesh(SCORCH_GEO, m);
      c.scale.set(radius * (0.85 + Math.random() * 0.3), radius, 1);
      c.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
      c.position.y = y;
      g.add(c);
    };
    if (crater) add(r * 1.35, 0x6b5a42, 0.55, 0.012);
    add(r, 0x161412, 0.6, 0.016);
    if (crater) add(r * 0.5, 0x0c0a09, 0.7, 0.02);
    g.position.set(x, 0, z);
    this.addLeftover(g, mats, 45, 0, x, z);
  }

  /** The burned-out hull of a destroyed vehicle. */
  private wreck(x: number, z: number, r: number, id: number): void {
    const g = new THREE.Group();
    const hull = new THREE.MeshLambertMaterial({ color: 0x2b2725 });
    const rust = new THREE.MeshLambertMaterial({ color: 0x4a3426 });
    const a = new THREE.Mesh(BOX_GEO, hull);
    a.scale.set(r * 1.5, 0.22, r * 2.1);
    a.position.y = 0.11;
    const b = new THREE.Mesh(BOX_GEO, rust);
    b.scale.set(r * 0.9, 0.16, r * 0.9);
    b.position.set(r * 0.15, 0.3, -r * 0.1);
    b.rotation.set(0.15, 0.6, 0.1);
    g.add(a, b);
    g.rotation.y = (id * 1.7) % (Math.PI * 2);
    g.position.set(x, 0, z);
    this.addLeftover(g, [hull, rust], 60, 18, x, z);
  }

  /** A pile of broken concrete and beams where a building stood. */
  private rubble(x: number, z: number, size: number): void {
    const g = new THREE.Group();
    const mats = [new THREE.MeshLambertMaterial({ color: 0x8a857c }), new THREE.MeshLambertMaterial({ color: 0x57534e }), new THREE.MeshLambertMaterial({ color: 0x3b2f26 })];
    const n = 5 + size * 4;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(BOX_GEO, mats[i % 3]);
      const sz = 0.15 + Math.random() * 0.35 * Math.min(2, size);
      m.scale.set(sz * (1 + Math.random()), sz * 0.6, sz);
      m.position.set((Math.random() - 0.5) * size * 0.85, sz * 0.25, (Math.random() - 0.5) * size * 0.85);
      m.rotation.set(Math.random() * 0.6, Math.random() * 3, Math.random() * 0.6);
      g.add(m);
    }
    g.position.set(x, 0, z);
    this.addLeftover(g, mats, 75, 12, x, z);
  }

  private updateEffects(dt: number): void {
    // leftovers fade away after a while; fresh wrecks keep smoking
    for (let i = this.leftovers.length - 1; i >= 0; i--) {
      const l = this.leftovers[i];
      const age = this.time - l.t0;
      if (age > l.life) {
        this.scene.remove(l.obj);
        this.leftovers.splice(i, 1);
        continue;
      }
      const fade = Math.min(1, (l.life - age) / 8);
      for (const m of l.mats) (m as THREE.MeshLambertMaterial).opacity = (m.userData.base ?? 1) * fade;
      if (l.smoke > 0 && age < l.smoke && Math.random() < dt * 4) this.burst(l.x + (Math.random() - 0.5) * 0.4, 0.4, l.z + (Math.random() - 0.5) * 0.4, 1, 0x3f3f46, 0.2, 0.2, 2, -0.8);
    }
    // projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const t = (this.time - p.t0) / p.dur;
      if (t >= 1) {
        this.scene.remove(p.mesh);
        this.projPool.push(p.mesh);
        this.projectiles.splice(i, 1);
        if (p.style === 'laser') {
          if (p.to.y < 1.5) this.scorch(p.to.x, p.to.z, 0.35);
          this.burst(p.to.x, p.to.y, p.to.z, 16, 0xf43f5e, 3, 0.14, 0.6, -1);
          this.burst(p.to.x, p.to.y, p.to.z, 10, 0xe879f9, 2, 0.1, 0.5, -1);
        } else if (p.style === 'fire') {
          this.burst(p.to.x, p.to.y, p.to.z, 10, 0xf97316, 2, 0.14, 0.6, -1);
          this.burst(p.to.x, p.to.y, p.to.z, 6, 0xfde047, 1.5, 0.1, 0.5, -1);
        } else if (p.style === 'cannon') {
          this.scorch(p.to.x, p.to.z, 0.45);
          this.burst(p.to.x, 0.3, p.to.z, 14, 0x1f2937, 3, 0.14, 0.8);
          this.burst(p.to.x, 0.4, p.to.z, 8, 0xfb923c, 2, 0.16, 0.4, -1);
        } else if (p.splash) {
          this.burst(p.to.x, 0.3, p.to.z, p.style === 'boulder' ? 20 : 12, 0xa8a29e, 2.5, 0.12, 0.8);
          if (p.to.y < 1.5) this.scorch(p.to.x, p.to.z, p.style === 'boulder' ? 0.9 : 0.6, true);
        }
        continue;
      }
      if (p.style === 'laser') {
        // a beam from the gun to the target that flashes and thins out
        p.mesh.position.lerpVectors(p.from, p.to, 0.5);
        p.mesh.lookAt(p.to);
        const w = 0.16 * (1 - t) + 0.02;
        p.mesh.scale.set(w, w, p.from.distanceTo(p.to));
        continue;
      }
      const pos = new THREE.Vector3().lerpVectors(p.from, p.to, t);
      pos.y += Math.sin(t * Math.PI) * p.arc;
      const next = new THREE.Vector3().lerpVectors(p.from, p.to, Math.min(1, t + 0.05));
      next.y += Math.sin(Math.min(1, t + 0.05) * Math.PI) * p.arc;
      p.mesh.position.copy(pos);
      p.mesh.lookAt(next);
      if (p.style === 'rock' || p.style === 'boulder') p.mesh.rotation.x += this.time * 5;
      if (p.style === 'fire' && Math.random() < 0.6) this.burst(pos.x, pos.y, pos.z, 1, Math.random() < 0.5 ? 0xf97316 : 0xfde047, 0.3, 0.1, 0.35, -0.5);
    }
    // particles
    let k = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const q = this.particles[i];
      q.life -= dt;
      if (q.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      q.vy -= q.gravity * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.z += q.vz * dt;
      if (q.y < 0.05 && q.gravity > 0) {
        q.y = 0.05;
        q.vy *= -0.3;
        q.vx *= 0.6;
        q.vz *= 0.6;
      }
      const sz = q.size * Math.min(1, (q.life / q.max) * 2);
      tmpM.compose(tmpV.set(q.x, q.y, q.z), tmpQ.setFromAxisAngle(UP, q.life * 4), tmpS.set(sz, sz, sz));
      this.particleMesh.setMatrixAt(k, tmpM);
      this.particleMesh.setColorAt(k, q.color);
      k++;
    }
    this.particleMesh.count = k;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    // click markers
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      const t = (this.time - m.t0) / 0.5;
      if (t >= 1) {
        this.scene.remove(m.mesh);
        m.mesh.geometry.dispose();
        this.markers.splice(i, 1);
        continue;
      }
      const sc = 1.4 - t;
      m.mesh.scale.set(sc, sc, sc);
      (m.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
    }
  }

  dispose(): void {
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/** Trees come in three looks (leafy, pine, round) chosen by id: only the look differs. */
function modelKey(e: Entity): string {
  if (e.kind !== 'tree') return e.kind;
  const k = e.id % 3;
  return k === 0 ? 'tree' : k === 1 ? 'tree_pine' : 'tree_round';
}

/** A soft vertical sky gradient for the background. */
function skyTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#5b8fc9');
  grad.addColorStop(0.6, '#a9c6de');
  grad.addColorStop(1, '#d9e3e8');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Geometry for one model part: boxes, or rounded shapes for barrels, wheels, heads, trees... */
function partGeometry(part: Part, seg: number): THREE.BufferGeometry {
  const [sx, sy, sz] = part.s;
  switch (shapeOf(part)) {
    case 'cyly': return new THREE.CylinderGeometry(0.5, 0.5, 1, seg).scale(sx, sy, sz);
    case 'cylx': return new THREE.CylinderGeometry(0.5, 0.5, 1, seg).rotateZ(Math.PI / 2).scale(sx, sy, sz);
    case 'cylz': return new THREE.CylinderGeometry(0.5, 0.5, 1, seg).rotateX(Math.PI / 2).scale(sx, sy, sz);
    case 'sphere': return new THREE.SphereGeometry(0.5, seg, Math.max(6, seg - 4)).scale(sx, sy, sz);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, seg).scale(sx, sy, sz);
    case 'dome': return new THREE.SphereGeometry(0.5, seg, Math.max(4, seg >> 1), 0, Math.PI * 2, 0, Math.PI / 2).scale(sx, sy * 2, sz).translate(0, -sy / 2, 0);
    default: return new THREE.BoxGeometry(sx, sy, sz);
  }
}

const SCORCH_GEO = new THREE.CircleGeometry(1, 18);
const BOX_GEO = new THREE.BoxGeometry(1, 1, 1);
