import type { Direction } from '../schoolMap';

/**
 * Normalizes a camera quarter-turn index into 0..3.
 */
export function normalizeQuarterTurns(quarterTurns: number): number {
  return ((Math.round(quarterTurns) % 4) + 4) % 4;
}

/**
 * Returns the camera azimuth (radians around world Y) for an isometric view.
 * At quarterTurns = 0, azimuth = PI/4 (+X, +Z diagonal looking toward origin).
 */
export function getCameraAzimuth(quarterTurns: number): number {
  return Math.PI / 4 + normalizeQuarterTurns(quarterTurns) * (Math.PI / 2);
}

/**
 * Maps screen-space input (screenDx: +right/-left, screenDy: +down/-up)
 * into world-space (wx, wy -> Three.js X, Z) movement vector aligned to
 * the current isometric camera orientation.
 */
export function screenInputToWorldDelta(
  screenDx: number,
  screenDy: number,
  quarterTurns = 0
): { wx: number; wy: number } {
  const azimuth = getCameraAzimuth(quarterTurns);
  const c = Math.cos(azimuth) * Math.SQRT2;
  const s = Math.sin(azimuth) * Math.SQRT2;
  return {
    wx: screenDx * c + screenDy * s,
    wy: -screenDx * s + screenDy * c,
  };
}

/**
 * Derives a compact 4-cardinal Direction from a world movement vector
 * for lightweight network compatibility, while local 3D rigs also support
 * smooth yaw interpolation.
 */
export function worldDeltaToDirection(wx: number, wy: number, fallback: Direction = 's'): Direction {
  if (Math.abs(wx) < 1e-4 && Math.abs(wy) < 1e-4) return fallback;
  if (Math.abs(wx) >= Math.abs(wy)) {
    return wx >= 0 ? 'e' : 'w';
  }
  return wy >= 0 ? 's' : 'n';
}

export function directionToYaw(dir: Direction): number {
  switch (dir) {
    case 's':
      return 0;
    case 'e':
      return Math.PI / 2;
    case 'n':
      return Math.PI;
    case 'w':
      return -Math.PI / 2;
  }
}

export function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, Math.max(0, alpha));
}
