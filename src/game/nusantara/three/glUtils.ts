import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

let cachedSoftwareGl: boolean | null = null;

/**
 * Probes WebGL renderer string once per page to detect software rasterizers
 * (SwiftShader/llvmpipe) so we can disable expensive MSAA/shadow-maps and
 * yield after draw calls.
 */
export function detectSoftwareGl(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  if (typeof document === 'undefined') {
    cachedSoftwareGl = false;
    return false;
  }
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) {
      cachedSoftwareGl = false;
      return false;
    }
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    cachedSoftwareGl = false;
  }
  return cachedSoftwareGl;
}

/**
 * Schedules the next animation frame cleanly on hardware GPUs and avoids
 * starving headless Chromium's SwiftShader renderer.
 */
export function scheduleNextFrame(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
  cb: (now: number) => void
): () => void {
  let cancelled = false;
  let rafId = 0;
  let timerId = 0;

  if (isSoftwareGl) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (sync) {
        setTimeout(() => gl.deleteSync(sync), 250);
      }
    }
    timerId = window.setTimeout(() => {
      if (cancelled) return;
      rafId = requestAnimationFrame(cb);
    }, 32);
  } else {
    rafId = requestAnimationFrame(cb);
  }

  return () => {
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (timerId) clearTimeout(timerId);
  };
}

export function createStudioRenderer(
  canvas: HTMLCanvasElement,
  isSoftwareGl: boolean
): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isSoftwareGl,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = !isSoftwareGl;
  if (!isSoftwareGl) {
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  return renderer;
}

export function setupRoomEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene
): () => void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new RoomEnvironment();
  const rt = pmrem.fromScene(env, 0.04);
  scene.environment = rt.texture;
  scene.environmentIntensity = 0.72;
  env.dispose();
  pmrem.dispose();
  return () => {
    rt.dispose();
  };
}

export function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  options: { repeatX?: number; repeatY?: number; maxAnisotropy?: number } = {}
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    draw(ctx, width, height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (options.repeatX || options.repeatY) {
    tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  }
  if (options.maxAnisotropy) {
    tex.anisotropy = options.maxAnisotropy;
  }
  tex.needsUpdate = true;
  return tex;
}

export function createGrassGroundTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#47b86f';
      ctx.fillRect(0, 0, w, h);
      // Soft mowed lawn checker stripes + organic specks
      ctx.fillStyle = '#3fae66';
      ctx.fillRect(0, 0, w / 2, h / 2);
      ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
      for (let i = 0; i < 420; i++) {
        const x = (i * 73) % w;
        const y = (i * 137) % h;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(15,83,45,0.09)';
        ctx.fillRect(x, y, 3, 5);
      }
    },
    { repeatX: 28, repeatY: 28, maxAnisotropy: 4 }
  );
}

export function createBatikTexture(baseHex = '#1e3a8a', goldHex = '#f59e0b'): THREE.CanvasTexture {
  return createCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = goldHex;
    ctx.lineWidth = 2;
    for (let y = -16; y <= h + 16; y += 24) {
      for (let x = -16; x <= w + 16; x += 24) {
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(254, 243, 199, 0.35)';
        ctx.beginPath();
        ctx.arc(x + 12, y + 12, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

export function createChalkboardTexture(): THREE.CanvasTexture {
  return createCanvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#14532d';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let i = 0; i < 180; i++) {
      ctx.fillRect((i * 41) % w, (i * 29) % h, 10, 2);
    }
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('E = mc²   a²+b²=c²', 18, 42);
    ctx.fillStyle = '#fde68a';
    ctx.font = '15px sans-serif';
    ctx.fillText('Fotosintesis · H₂O + CO₂', 18, 76);
    ctx.fillStyle = '#93c5fd';
    ctx.fillText('Tekan [E] untuk Ujian Kilat', 18, 104);
  });
}

export function createFlagTexture(): THREE.CanvasTexture {
  return createCanvasTexture(128, 84, (ctx, w, h) => {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 0, w, h / 2);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, h / 2, w, h / 2);
  });
}

export function createChessBoardTexture(): THREE.CanvasTexture {
  return createCanvasTexture(256, 256, (ctx, w, h) => {
    const cell = w / 8;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#f4e4c1' : '#6b3e1b';
        ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }
    ctx.strokeStyle = '#3f220d';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
  });
}

export function createSoccerBallTexture(): THREE.CanvasTexture {
  return createCanvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0f172a';
    const spots: [number, number, number][] = [
      [32, 32, 16],
      [96, 32, 16],
      [160, 32, 16],
      [224, 32, 16],
      [64, 92, 16],
      [128, 92, 16],
      [192, 92, 16],
      [0, 92, 14],
      [256, 92, 14],
    ];
    spots.forEach(([cx, cy, rad]) => {
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const ang = (i * Math.PI * 2) / 5 - Math.PI / 2;
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    });
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.3)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, w, h);
  });
}
