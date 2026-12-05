// 3D tier ("Gran salon"): procedural glass chess set on a polished marble board.
// Lazy-loaded by fx/index.js. Everything is procedural: no external models or textures.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { animate } from 'animejs';
import { freeRegion } from './layout.js';

const GOLD = 0xd8b46a;
const FILES = 'abcdefgh';

// Brightness knobs ("Ajustar el brillo" in docs/fx.md). Lower = calmer, the gold glow stays.
const EXPOSURE = 0.95;          // tone mapping exposure (same in split and stacked layouts)
const ENV_INTENSITY = 0.55;     // environment map intensity
const BLOOM_STRENGTH = 0.45;    // was 0.6
const BLOOM_RADIUS = 0.7;
const BLOOM_THRESHOLD = 0.7;    // was 0.6: only the brightest highlights bloom
const GLOW_BASE = 0.7;          // emissive intensity of the last-move squares (was 0.95)
const GLOW_PULSE = 0.2;         // pulse amplitude around GLOW_BASE (was 0.3)
const FILL_LIGHT = 18;          // central gold point light (was 24)

// Quality levels: 0 full, 1 no bloom, 2 cheap materials (no transmission), 3 give up.
const FPS_OK = 45;
const FPS_MIN = 30;

const pos = (sq) => new THREE.Vector3(FILES.indexOf(sq[0]) - 3.5, 0, 8 - Number(sq[1]) - 3.5);
const lerp = (a, b, t) => a + (b - a) * t;

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Procedural marble: a base colour with soft blotches and thin veins (seeded, reproducible). */
function marbleTexture(base, vein, seed) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rnd = mulberry32(seed);
  ctx.fillStyle = base; ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 40; i++) {
    const g = ctx.createRadialGradient(rnd() * size, rnd() * size, 0, rnd() * size, rnd() * size, 30 + rnd() * 70);
    g.addColorStop(0, `${vein}22`); g.addColorStop(1, `${vein}00`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  }
  ctx.strokeStyle = vein; ctx.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    ctx.globalAlpha = 0.12 + rnd() * 0.3; ctx.lineWidth = 0.5 + rnd() * 1.4;
    ctx.beginPath(); ctx.moveTo(rnd() * size, rnd() * size);
    ctx.bezierCurveTo(rnd() * size, rnd() * size, rnd() * size, rnd() * size, rnd() * size, rnd() * size);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function spriteTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

// ───────────── Piece geometry (one per type, shared by every piece) ─────────────

function buildGeometries() {
  const lathe = (pts) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 40);
  const sphere = (r, y, sy = 1) => { const g = new THREE.SphereGeometry(r, 24, 16); g.scale(1, sy, 1); g.translate(0, y, 0); return g; };
  const box = (w, h, d, y) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(0, y, 0); return g; };
  const merge = (parts) => {
    // mergeGeometries needs all-indexed or all-non-indexed (ExtrudeGeometry is non-indexed).
    const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
    parts.forEach((g) => g.dispose());
    return merged;
  };

  // Knight: lathe base + bevelled extrusion of a horse-head silhouette (faces +x).
  const head = new THREE.Shape();
  [[-0.2, 0], [0.2, 0], [0.16, 0.14], [0.04, 0.26], [0.12, 0.3], [0.27, 0.34], [0.29, 0.44], [0.2, 0.54],
    [0.08, 0.64], [-0.02, 0.72], [-0.08, 0.62], [-0.18, 0.5], [-0.24, 0.28]]
    .forEach(([x, y], i) => (i ? head.lineTo(x, y) : head.moveTo(x, y)));
  const horse = new THREE.ExtrudeGeometry(head, {
    depth: 0.16, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 8,
  });
  horse.translate(0, 0.18, -0.08);

  return {
    p: merge([lathe([[0, 0], [0.3, 0], [0.3, 0.05], [0.24, 0.09], [0.15, 0.2], [0.11, 0.35], [0.17, 0.38], [0.17, 0.42], [0.09, 0.44], [0, 0.44]]), sphere(0.16, 0.58)]),
    r: lathe([[0, 0], [0.33, 0], [0.33, 0.06], [0.26, 0.12], [0.21, 0.26], [0.21, 0.58], [0.29, 0.62], [0.29, 0.78], [0.2, 0.78], [0.2, 0.7], [0, 0.7]]),
    b: merge([lathe([[0, 0], [0.32, 0], [0.32, 0.06], [0.24, 0.12], [0.13, 0.3], [0.1, 0.52], [0.19, 0.56], [0.19, 0.6], [0.1, 0.63], [0, 0.63]]), sphere(0.15, 0.8, 1.5), sphere(0.045, 1.07)]),
    q: merge([lathe([[0, 0], [0.35, 0], [0.35, 0.07], [0.26, 0.13], [0.14, 0.38], [0.11, 0.7], [0.22, 0.76], [0.22, 0.82], [0.13, 0.86], [0.3, 1.05], [0.24, 1.05], [0.1, 0.98], [0, 0.98]]), sphere(0.07, 1.12)]),
    k: merge([lathe([[0, 0], [0.36, 0], [0.36, 0.07], [0.27, 0.14], [0.15, 0.4], [0.12, 0.78], [0.23, 0.84], [0.23, 0.9], [0.14, 0.94], [0.27, 1.12], [0.2, 1.12], [0, 1.06]]), box(0.07, 0.26, 0.07, 1.27), box(0.2, 0.07, 0.07, 1.3)]),
    n: merge([lathe([[0, 0], [0.32, 0], [0.32, 0.06], [0.25, 0.12], [0.22, 0.2], [0, 0.2]]), horse]),
    ring: (() => { const g = new THREE.TorusGeometry(0.27, 0.022, 8, 40); g.rotateX(Math.PI / 2); g.translate(0, 0.075, 0); return g; })(),
  };
}

/**
 * @param {{ onFail?: () => void }} options  onFail: called when 3D gives up (low fps / context lost).
 * @returns {Promise<object>} board with setPieces / move / ripple / celebrate / dispose
 */
export async function createBoard3D({ onFail } = {}) {
  const canvas = document.createElement('canvas');
  canvas.id = 'fx-bg';
  canvas.className = 'fx-b3d';
  canvas.setAttribute('aria-hidden', 'true');

  // Throws when WebGL is unavailable: fx/index.js then falls back to 2D.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  document.body.prepend(canvas);

  const lowEnd = (navigator.hardwareConcurrency ?? 8) <= 4;
  let level = lowEnd ? 1 : 0;
  let disposed = false;

  let width = innerWidth; let height = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x07070a);
  scene.fog = new THREE.Fog(0x07070a, 20, 45);

  const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 80);

  // Environment map from RoomEnvironment (cheap, no Reflector).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = ENV_INTENSITY;
  roomEnv.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
  pmrem.dispose();

  scene.add(new THREE.AmbientLight(0xffffff, 0.12));
  const key = new THREE.DirectionalLight(0xffe2b0, 1.1);
  key.position.set(5, 9, 4);
  const fill = new THREE.PointLight(GOLD, FILL_LIGHT, 0, 2);
  fill.position.set(0, 3.2, 0);
  scene.add(key, fill);

  // ───────────── Materials ─────────────
  const textures = [
    marbleTexture('#6b5230', '#c9a566', 11),
    marbleTexture('#0b0b0e', '#3a3a44', 29),
  ];
  const boardMat = (map) => new THREE.MeshPhysicalMaterial({
    map, roughness: 0.2, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.06,
  });
  const glowOf = (mat) => {
    const m = mat.clone();
    m.emissive = new THREE.Color(GOLD);
    m.emissiveIntensity = 1;
    return m;
  };
  const lightMat = boardMat(textures[0]);
  const darkMat = boardMat(textures[1]);
  const lightGlow = glowOf(lightMat);
  const darkGlow = glowOf(darkMat);
  const goldMat = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.28 });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, metalness: 0.6, roughness: 0.4 });

  let glass = {
    w: new THREE.MeshPhysicalMaterial({
      color: 0xfff0d8, roughness: 0.06, transmission: 1, thickness: 0.5, ior: 1.5,
      attenuationColor: new THREE.Color(0xffe0a8), attenuationDistance: 1.2, clearcoat: 1,
      emissive: new THREE.Color(0x2b2518), // lifts the glass a little so white reads as white on a dark scene
    }),
    b: new THREE.MeshPhysicalMaterial({
      color: 0x111114, roughness: 0.08, transmission: 0.7, thickness: 0.6, ior: 1.55,
      attenuationColor: new THREE.Color(0x050507), attenuationDistance: 0.5, clearcoat: 1,
    }),
  };
  const cheap = {
    w: new THREE.MeshStandardMaterial({ color: 0xcfc6b4, roughness: 0.25, metalness: 0.1 }),
    b: new THREE.MeshStandardMaterial({ color: 0x0d0d10, roughness: 0.2, metalness: 0.5 }),
  };
  let useCheap = false;
  const bodyMat = (color) => (useCheap ? cheap : glass)[color];

  // ───────────── Board ─────────────
  const squareGeo = new THREE.BoxGeometry(1, 0.2, 1);
  const board = new THREE.Group();
  const squares = new Map();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const dark = (r + c) % 2 === 1;
      const mesh = new THREE.Mesh(squareGeo, dark ? darkMat : lightMat);
      mesh.position.set(c - 3.5, -0.1, r - 3.5);
      mesh.userData.dark = dark;
      board.add(mesh);
      squares.set(`${FILES[c]}${8 - r}`, mesh);
    }
  }
  const slab = (w, h, d, x, y, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    board.add(m);
  };
  slab(9, 0.3, 9, 0, -0.35, 0, baseMat);
  slab(8.6, 0.24, 0.12, 0, -0.08, 4.06, goldMat);
  slab(8.6, 0.24, 0.12, 0, -0.08, -4.06, goldMat);
  slab(0.12, 0.24, 8.0, 4.06, -0.08, 0, goldMat);
  slab(0.12, 0.24, 8.0, -4.06, -0.08, 0, goldMat);
  scene.add(board);

  // ───────────── Pieces ─────────────
  const geos = buildGeometries();
  const pieces = new Map(); // square -> Group

  function makePiece(sq, type, color) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(geos[type], bodyMat(color));
    if (type === 'n') body.rotation.y = color === 'w' ? Math.PI / 2 : -Math.PI / 2; // face the opponent
    group.add(body, new THREE.Mesh(geos.ring, goldMat));
    group.position.copy(pos(sq));
    group.userData = { type, color, body };
    scene.add(group);
    pieces.set(sq, group);
    return group;
  }

  const removePiece = (group) => scene.remove(group); // geometries/materials are shared: not disposed here

  // ───────────── Highlights ─────────────
  let glowing = [];
  function setGlow(squaresList) {
    glowing.forEach((m) => { m.material = m.userData.dark ? darkMat : lightMat; });
    glowing = squaresList.map((s) => squares.get(s)).filter(Boolean);
    glowing.forEach((m) => { m.material = m.userData.dark ? darkGlow : lightGlow; });
  }

  // ───────────── Particles (capture burst) ─────────────
  const sprite = spriteTexture();
  const bursts = [];
  function burst(at, count = 70, up = 0) {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = 1.2 + Math.random() * 2.4;
      positions.set([at.x, at.y + 0.4, at.z], i * 3);
      velocities.set([Math.sin(phi) * Math.cos(theta) * speed, Math.abs(Math.cos(phi)) * speed + up, Math.sin(phi) * Math.sin(theta) * speed], i * 3);
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      map: sprite, color: new THREE.Color(GOLD).multiplyScalar(2.2), size: 0.2, sizeAttenuation: true,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    scene.add(points);
    bursts.push({ points, velocities, age: 0, life: 1.4 });
  }

  function updateBursts(dt) {
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.age += dt;
      if (b.age >= b.life) {
        scene.remove(b.points);
        b.points.geometry.dispose();
        b.points.material.dispose();
        bursts.splice(i, 1);
        continue;
      }
      const p = b.points.geometry.attributes.position;
      for (let k = 0; k < p.count; k++) {
        b.velocities[k * 3 + 1] -= 3.2 * dt;
        p.array[k * 3] += b.velocities[k * 3] * dt;
        p.array[k * 3 + 1] += b.velocities[k * 3 + 1] * dt;
        p.array[k * 3 + 2] += b.velocities[k * 3 + 2] * dt;
      }
      p.needsUpdate = true;
      b.points.material.opacity = 1 - b.age / b.life;
    }
  }

  // ───────────── Moves ─────────────
  function hop(group, from, to, height, duration, onProgress) {
    return new Promise((resolve) => {
      const a = pos(from); const b = pos(to);
      const proxy = { t: 0 };
      animate(proxy, {
        t: 1,
        duration,
        ease: 'inOutSine',
        onUpdate: () => {
          if (disposed) return;
          group.position.set(lerp(a.x, b.x, proxy.t), Math.sin(Math.PI * proxy.t) * height, lerp(a.z, b.z, proxy.t));
          onProgress?.(proxy.t);
        },
        onComplete: () => { if (!disposed) group.position.copy(b); resolve(); },
      });
    });
  }

  async function move(m) {
    const mover = pieces.get(m.from);
    if (!mover || disposed) return;
    pieces.delete(m.from);
    setGlow([m.from, m.to]);

    const victimSq = m.enPassantSquare ?? m.to;
    const victim = m.captured ? pieces.get(victimSq) : null;
    if (victim) pieces.delete(victimSq);
    let victimGone = false;
    const killVictim = () => {
      if (!victim || victimGone) return;
      victimGone = true;
      burst(victim.position);
      removePiece(victim);
    };

    const jobs = [hop(mover, m.from, m.to, m.piece === 'n' ? 1.5 : 0.7, 1000, (t) => { if (t > 0.82) killVictim(); })];
    if (m.castlingRookFrom) {
      const rook = pieces.get(m.castlingRookFrom);
      pieces.delete(m.castlingRookFrom);
      if (rook) { pieces.set(m.castlingRookTo, rook); jobs.push(hop(rook, m.castlingRookFrom, m.castlingRookTo, 0.4, 1000)); }
    }
    pieces.set(m.to, mover);
    await Promise.all(jobs);
    killVictim();

    if (m.promotion && !disposed) {
      removePiece(mover);
      pieces.delete(m.to);
      makePiece(m.to, m.promotion, m.color);
      burst(pos(m.to), 50);
      ripple();
    }
  }

  // ───────────── Ripple / celebrate ─────────────
  function ripple() {
    if (disposed) return;
    const geometry = new THREE.RingGeometry(0.94, 1, 96);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(GOLD).multiplyScalar(2), transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const ring = new THREE.Mesh(geometry, material);
    ring.position.y = 0.13;
    ring.scale.setScalar(0.01);
    scene.add(ring);
    const proxy = { t: 0 };
    animate(proxy, {
      t: 1,
      duration: 1600,
      ease: 'outCubic',
      onUpdate: () => { ring.scale.setScalar(0.01 + proxy.t * 7); material.opacity = 1 - proxy.t; },
      onComplete: () => { scene.remove(ring); geometry.dispose(); material.dispose(); },
    });
  }

  function celebrate() {
    ripple();
    burst(new THREE.Vector3(0, 0.6, 0), 160, 2.5);
    setTimeout(() => ripple(), 350);
  }

  // ───────────── Camera: slow orbit + mouse / scroll parallax ─────────────
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  let scrollP = 0; let scrollS = 0;
  const onPointer = (e) => { mouse.x = (e.clientX / innerWidth) * 2 - 1; mouse.y = (e.clientY / innerHeight) * 2 - 1; };
  const onScroll = () => { scrollP = scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight); };
  addEventListener('pointermove', onPointer, { passive: true });
  addEventListener('scroll', onScroll, { passive: true });

  // Split layout: the canvas stays full-viewport; the board is centered in the free half by shifting
  // the projection centre (setViewOffset), which keeps the perspective undistorted. The orbit radius is
  // fitted so the whole board (frame + pieces, at the widest orbit angle) fits in that free half.
  const FOV_TAN = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const BOARD_SPAN = 13.2; // widest horizontal extent of the board over the orbit + parallax, in world units
  let baseRadius = 17;
  let split = false;
  let orbitAmp = 0.7;

  function applyLayout() {
    const r = freeRegion();
    split = r.split;
    if (split) {
      // visible world height needed so BOARD_SPAN fills ~90% of the free width
      const needH = (BOARD_SPAN / 0.9) * (height / r.width);
      baseRadius = Math.max(15, needH / (2 * FOV_TAN));
      orbitAmp = 0.32;
      camera.setViewOffset(width, height, width / 2 - r.centerX, 0, width, height);
      renderer.toneMappingExposure = EXPOSURE;
      scene.environmentIntensity = ENV_INTENSITY;
    } else {
      baseRadius = 17 * Math.max(1, 1.3 / camera.aspect);
      orbitAmp = 0.7;
      camera.clearViewOffset();
      renderer.toneMappingExposure = EXPOSURE;
      scene.environmentIntensity = ENV_INTENSITY;
    }
    camera.updateProjectionMatrix();
  }

  function updateCamera(t, dt) {
    const k = 1 - Math.exp(-3 * dt);
    mouse.sx += (mouse.x - mouse.sx) * k; mouse.sy += (mouse.y - mouse.sy) * k;
    scrollS += (scrollP - scrollS) * k;
    const theta = Math.sin(t * 0.07) * orbitAmp + mouse.sx * (split ? 0.05 : 0.08);
    const phi = 0.72 - mouse.sy * 0.04 + scrollS * 0.12;
    const radius = baseRadius * (1 - (split ? 0.03 : 2 / 17) * scrollS);
    camera.position.set(
      Math.sin(theta) * Math.cos(phi) * radius,
      Math.sin(phi) * radius,
      Math.cos(theta) * Math.cos(phi) * radius,
    );
    camera.lookAt(0, split ? 0 : -scrollS * 1.2, 0);
  }

  // ───────────── Post-processing ─────────────
  const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: lowEnd ? 0 : 4 });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(Math.min(devicePixelRatio, 2));
  composer.setSize(width, height);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.6, 0.7, 0.6);
  bloom.enabled = level === 0;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  applyLayout();

  // ───────────── Adaptive quality ─────────────
  let frames = 0; let windowStart = performance.now(); let warmup = 1;
  function evaluateFps(fps) {
    if (fps >= FPS_OK) return;
    if (level === 0) {
      level = 1; bloom.enabled = false;
    } else if (level === 1) {
      level = 2; useCheap = true;
      pieces.forEach((g) => { g.userData.body.material = cheap[g.userData.color]; });
      glass.w.dispose(); glass.b.dispose();
    } else if (level === 2 && fps < FPS_MIN) {
      level = 3; fail(); return;
    } else {
      return;
    }
    warmup = 1; // let the new level settle before measuring again
    console.info(`[fx] quality level ${level} (${fps.toFixed(0)} fps)`);
  }

  // ───────────── Loop / lifecycle ─────────────
  let last = performance.now();
  let time = 0;

  function tick() {
    const nowMs = performance.now();
    const dt = Math.min((nowMs - last) / 1000, 0.1);
    last = nowMs;
    time += dt;
    const pulse = GLOW_BASE + GLOW_PULSE * Math.sin(time * 2.4); // ~0.4 Hz: nowhere near a flash
    lightGlow.emissiveIntensity = pulse; darkGlow.emissiveIntensity = pulse;
    updateCamera(time, dt);
    updateBursts(dt);
    composer.render(dt);

    frames++;
    const now = performance.now();
    if (now - windowStart >= 2000) {
      const fps = (frames * 1000) / (now - windowStart);
      frames = 0; windowStart = now;
      if (warmup > 0) warmup--; else evaluateFps(fps);
    }
  }

  const start = () => { last = performance.now(); frames = 0; windowStart = performance.now(); warmup = 1; renderer.setAnimationLoop(tick); };
  const onVisibility = () => { if (disposed) return; if (document.hidden) renderer.setAnimationLoop(null); else start(); };
  document.addEventListener('visibilitychange', onVisibility);

  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (disposed) return;
      width = innerWidth; height = innerHeight;
      camera.aspect = width / height; camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      composer.setSize(width, height);
      applyLayout();
    }, 150);
  };
  addEventListener('resize', onResize);

  const onContextLost = (e) => { e.preventDefault(); fail(); };
  canvas.addEventListener('webglcontextlost', onContextLost);
  addEventListener('pagehide', dispose);

  function dispose() {
    if (disposed) return;
    disposed = true;
    renderer.setAnimationLoop(null);
    clearTimeout(resizeTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    removeEventListener('resize', onResize);
    removeEventListener('pointermove', onPointer);
    removeEventListener('scroll', onScroll);
    removeEventListener('pagehide', dispose);
    canvas.removeEventListener('webglcontextlost', onContextLost);

    bursts.forEach((b) => { b.points.geometry.dispose(); b.points.material.dispose(); });
    bursts.length = 0;
    scene.traverse((o) => {
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      mats.forEach((m) => m.dispose());
    });
    Object.values(geos).forEach((g) => g.dispose());
    [lightMat, darkMat, lightGlow, darkGlow, goldMat, baseMat, glass.w, glass.b, cheap.w, cheap.b].forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
    sprite.dispose();
    envTarget.dispose();
    composer.dispose();
    target.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }

  function fail() {
    if (disposed) return;
    dispose();
    onFail?.();
  }

  start();

  return {
    kind: '3d',
    setPieces(list) {
      pieces.forEach(removePiece);
      pieces.clear();
      setGlow([]);
      list.forEach((p) => makePiece(p.square, p.type, p.color));
    },
    move,
    ripple,
    celebrate,
    dispose,
  };
}
