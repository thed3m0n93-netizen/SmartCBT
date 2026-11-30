/**
 * Pure layout math, windowing, and preference helpers for Collection Views
 * (Grid, Dock, and Cover Flow). Kept framework-agnostic so every calculation
 * can be verified directly with `node:test`.
 */

export type CollectionViewMode = "grid" | "dock" | "coverflow";

const VALID_MODES = new Set<CollectionViewMode>(["grid", "dock", "coverflow"]);

/** Read saved view mode safely (falls back to `fallback` in SSR/private mode). */
export function readSavedViewMode(
  storageKey: string,
  fallback: CollectionViewMode = "grid",
): CollectionViewMode {
  try {
    if (typeof window === "undefined" || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(storageKey);
    if (raw && VALID_MODES.has(raw as CollectionViewMode)) {
      return raw as CollectionViewMode;
    }
  } catch {
    /* ignore storage restrictions */
  }
  return fallback;
}

/** Persist view mode preference safely. */
export function saveViewMode(storageKey: string, mode: CollectionViewMode): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(storageKey, mode);
  } catch {
    /* ignore storage restrictions */
  }
}

/** Clamp a 0-based index into `[0, max(0, length - 1)]`. */
export function clampIndex(index: number, length: number): number {
  if (length <= 0 || !Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(length - 1, Math.trunc(index)));
}

export interface CoverFlowWindowItem {
  index: number;
  offset: number;
}

/**
 * Window Cover Flow items around `activeIndex` so large datasets (100+ items)
 * never mount dozens of off-screen 3D layers simultaneously.
 */
export function getCoverFlowWindow(
  total: number,
  activeIndex: number,
  radius = 3,
): CoverFlowWindowItem[] {
  if (total <= 0) return [];
  const safeRadius = Math.max(1, Math.trunc(radius));
  const center = clampIndex(activeIndex, total);
  const start = Math.max(0, center - safeRadius);
  const end = Math.min(total - 1, center + safeRadius);
  const items: CoverFlowWindowItem[] = [];
  for (let index = start; index <= end; index += 1) {
    items.push({ index, offset: index - center });
  }
  return items;
}

export interface CoverFlowTransformMetrics {
  translateX: number;
  translateZ: number;
  rotateY: number;
  scale: number;
  opacity: number;
  zIndex: number;
  isCenter: boolean;
}

/**
 * Compute music-player-style 3D Cover Flow transform values from item offset
 * (`index - activeIndex`). Designed strictly around GPU-composited properties
 * (`transform` and `opacity`).
 */
export function computeCoverFlowCardMetrics(
  offset: number,
  compact = false,
): CoverFlowTransformMetrics {
  if (offset === 0) {
    return {
      translateX: 0,
      translateZ: compact ? 36 : 56,
      rotateY: 0,
      scale: 1,
      opacity: 1,
      zIndex: 40,
      isCenter: true,
    };
  }

  const sign = offset < 0 ? -1 : 1;
  const dist = Math.abs(offset);
  const baseGap = compact ? 155 : 225;
  const stepGap = compact ? 64 : 88;
  const translateX = sign * (baseGap + (dist - 1) * stepGap);
  const translateZ = -(90 + (dist - 1) * 55);
  const rotateY = -sign * Math.min(54, 40 + (dist - 1) * 5);
  const scale = Math.max(0.68, Number((0.86 - (dist - 1) * 0.065).toFixed(3)));
  const opacity = dist > 3 ? 0 : Math.max(0.28, Number((0.92 - (dist - 1) * 0.24).toFixed(3)));
  const zIndex = Math.max(1, 35 - dist * 6);

  return {
    translateX,
    translateZ,
    rotateY,
    scale,
    opacity,
    zIndex,
    isCenter: false,
  };
}

export interface DockTileMetrics {
  scale: number;
  translateY: number;
  zIndex: number;
}

/**
 * Compute macOS-dock-inspired magnification for a dock tile relative to the
 * hovered index (or resting state when `hoveredIndex` is null).
 */
export function computeDockTileMetrics(
  index: number,
  hoveredIndex: number | null,
  activeIndex: number,
): DockTileMetrics {
  const isActive = index === activeIndex;
  if (hoveredIndex === null) {
    return {
      scale: isActive ? 1.06 : 1,
      translateY: isActive ? -4 : 0,
      zIndex: isActive ? 10 : 1,
    };
  }

  const dist = Math.abs(index - hoveredIndex);
  if (dist === 0) {
    return { scale: 1.18, translateY: -10, zIndex: 20 };
  }
  if (dist === 1) {
    return { scale: 1.09, translateY: -5, zIndex: 14 };
  }
  if (dist === 2) {
    return { scale: 1.03, translateY: -2, zIndex: 8 };
  }
  return {
    scale: isActive ? 1.04 : 1,
    translateY: isActive ? -3 : 0,
    zIndex: isActive ? 6 : 1,
  };
}
