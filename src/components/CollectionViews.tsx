/**
 * SmartCBT — Collection View Switcher, Dock Stage & Music-Player Cover Flow
 *
 * Shared visualization modes for teacher management pages (Bank Soal, Modul
 * Belajar, Tugas, Manajemen Ujian):
 *   - `grid`      : Responsive multi-column card grid
 *   - `dock`      : Focused inspector spotlight + interactive magnifying bottom dock
 *   - `coverflow` : Music-player-style 3D perspective carousel with windowed DOM
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, Disc3, LayoutGrid, PanelBottom } from "lucide-react";
import { useI18n } from "../i18n";
import {
  clampIndex,
  computeCoverFlowCardMetrics,
  computeDockTileMetrics,
  getCoverFlowWindow,
  readSavedViewMode,
  saveViewMode,
  type CollectionViewMode,
} from "../lib/collection-views";
import { C, S, alpha } from "../styles/tokens";

export type { CollectionViewMode };

/** Hook that persists the active view mode per page in localStorage. */
export function useViewMode(
  storageKey: string,
  defaultMode: CollectionViewMode = "grid",
): [CollectionViewMode, (next: CollectionViewMode) => void] {
  const [mode, setModeState] = useState<CollectionViewMode>(() =>
    readSavedViewMode(storageKey, defaultMode),
  );

  const setMode = useCallback(
    (next: CollectionViewMode) => {
      setModeState(next);
      saveViewMode(storageKey, next);
    },
    [storageKey],
  );

  return [mode, setMode];
}

/* ── ViewModeSwitcher ────────────────────────────────────────────────────── */

export interface ViewModeSwitcherProps {
  value: CollectionViewMode;
  onChange: (mode: CollectionViewMode) => void;
  compact?: boolean;
  className?: string;
}

const VIEW_MODES: Array<{
  key: CollectionViewMode;
  label: string;
  titleKey: string;
  Icon: typeof LayoutGrid;
}> = [
  { key: "grid", label: "Grid", titleKey: "Tampilan Grid", Icon: LayoutGrid },
  { key: "dock", label: "Dock", titleKey: "Tampilan Dock", Icon: PanelBottom },
  { key: "coverflow", label: "Cover Flow", titleKey: "Tampilan Cover Flow", Icon: Disc3 },
];

export function ViewModeSwitcher({
  value,
  onChange,
  compact = false,
  className = "",
}: ViewModeSwitcherProps) {
  const { t } = useI18n();

  return (
    <div
      role="group"
      aria-label={t("Mode tampilan")}
      className={`inline-flex items-center gap-1 p-1 rounded-xl shrink-0 ${className}`}
      style={{
        background: C.base.surfaceSoft,
        border: `1px solid ${C.base.border}`,
        boxShadow: S.inset,
      }}
    >
      {VIEW_MODES.map(({ key, label, titleKey, Icon }) => {
        const active = value === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            title={t(titleKey)}
            onClick={() => onChange(key)}
            className={`inline-flex items-center gap-1.5 rounded-lg font-medium transition-all whitespace-nowrap shrink-0 ${
              compact ? "px-2.5 py-1.5 text-xs min-h-[32px]" : "px-3 py-1.5 text-xs sm:text-sm min-h-[36px]"
            }`}
            style={{
              background: active ? C.base.surface : "transparent",
              color: active ? C.base.text : C.base.textMuted,
              boxShadow: active ? S.control : "none",
              border: active ? `1px solid ${C.base.borderLight}` : "1px solid transparent",
              fontFamily: "var(--font-display)",
            }}
          >
            <Icon
              className={compact ? "w-3.5 h-3.5 shrink-0" : "w-4 h-4 shrink-0"}
              style={{ color: active ? C.brand.main : undefined }}
            />
            <span>{t(label)}</span>
          </button>
        );
      })}
    </div>
  );
}

export default ViewModeSwitcher;

/* ── CollectionCoverFlowStage ────────────────────────────────────────────── */

export interface CollectionCoverFlowStageProps<T> {
  items: T[];
  getKey: (item: T, index: number) => string;
  renderCard: (item: T, state: { isCenter: boolean; index: number }) => ReactNode;
  activeIndex?: number;
  onActiveIndexChange?: (index: number) => void;
  getTitle?: (item: T) => string;
  getSubtitle?: (item: T) => string;
  cardWidth?: number;
  stageHeight?: number;
  compact?: boolean;
}

export function CollectionCoverFlowStage<T>({
  items,
  getKey,
  renderCard,
  activeIndex: controlledIndex,
  onActiveIndexChange,
  getTitle,
  getSubtitle,
  cardWidth,
  stageHeight,
  compact = false,
}: CollectionCoverFlowStageProps<T>) {
  const { t } = useI18n();
  const [internalIndex, setInternalIndex] = useState(0);
  const pointerStartX = useRef<number | null>(null);

  const isControlled = controlledIndex !== undefined;
  const safeIndex = clampIndex(isControlled ? controlledIndex : internalIndex, items.length);

  useEffect(() => {
    if (!isControlled && internalIndex !== safeIndex) {
      setInternalIndex(safeIndex);
    }
  }, [isControlled, internalIndex, safeIndex]);

  const setActive = useCallback(
    (next: number) => {
      const clamped = clampIndex(next, items.length);
      if (!isControlled) setInternalIndex(clamped);
      onActiveIndexChange?.(clamped);
    },
    [isControlled, items.length, onActiveIndexChange],
  );

  if (items.length === 0) return null;

  const activeItem = items[safeIndex];
  const windowItems = getCoverFlowWindow(items.length, safeIndex, 3);
  const resolvedWidth = cardWidth ?? (compact ? 320 : 410);
  const resolvedHeight = stageHeight ?? (compact ? 330 : 430);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActive(safeIndex - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setActive(safeIndex + 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(items.length - 1);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea")) {
      pointerStartX.current = null;
      return;
    }
    pointerStartX.current = e.clientX;
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerStartX.current === null) return;
    const dx = e.clientX - pointerStartX.current;
    pointerStartX.current = null;
    if (Math.abs(dx) >= 44) {
      setActive(safeIndex + (dx < 0 ? 1 : -1));
    }
  };

  const activeTitle = getTitle ? getTitle(activeItem) : "";
  const activeSubtitle = getSubtitle ? getSubtitle(activeItem) : "";
  const progressPct =
    items.length <= 1 ? 100 : Math.round((safeIndex / (items.length - 1)) * 100);

  return (
    <div
      tabIndex={0}
      role="region"
      aria-roledescription="carousel"
      aria-label={t("Cover Flow")}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      className="rounded-2xl overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      style={{
        background: C.base.surface,
        border: `1px solid ${C.base.border}`,
        boxShadow: S.card,
      }}
    >
      {/* 3D Perspective Stage */}
      <div
        className="cbt-coverflow-stage relative w-full overflow-hidden select-none"
        style={{
          height: resolvedHeight,
          background: `radial-gradient(ellipse 75% 65% at 50% 44%, ${alpha(
            C.brand.main,
            8,
          )}, transparent 70%), linear-gradient(180deg, ${C.base.surfaceMuted} 0%, ${C.base.surfaceAlt} 72%, ${C.base.surfaceSoft} 100%)`,
        }}
      >
        {/* Subtle music-player horizon sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-20"
          style={{
            background: `linear-gradient(180deg, transparent 0%, ${alpha(C.brand.main, 5)} 100%)`,
            borderTop: `1px solid ${alpha(C.base.border, 45)}`,
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 bottom-5 -translate-x-1/2 w-[340px] max-w-[78%] h-5 rounded-full blur-md"
          style={{ background: alpha(C.base.dark, 18) }}
        />

        {/* Prev / Next floating side controls */}
        {items.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => setActive(safeIndex - 1)}
              disabled={safeIndex <= 0}
              aria-label={t("Item sebelumnya")}
              className="absolute left-3 top-1/2 -translate-y-1/2 z-50 w-10 h-10 rounded-full flex items-center justify-center transition-all disabled:opacity-30 disabled:cursor-not-allowed hover:scale-105"
              style={{
                background: C.base.surfaceElevated,
                border: `1px solid ${C.base.border}`,
                color: C.base.text,
                boxShadow: S.cardHover,
              }}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setActive(safeIndex + 1)}
              disabled={safeIndex >= items.length - 1}
              aria-label={t("Item berikutnya")}
              className="absolute right-3 top-1/2 -translate-y-1/2 z-50 w-10 h-10 rounded-full flex items-center justify-center transition-all disabled:opacity-30 disabled:cursor-not-allowed hover:scale-105"
              style={{
                background: C.base.surfaceElevated,
                border: `1px solid ${C.base.border}`,
                color: C.base.text,
                boxShadow: S.cardHover,
              }}
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}

        {/* Windowed 3D Track */}
        <div className="cbt-coverflow-track relative w-full h-full">
          {windowItems.map(({ index, offset }) => {
            const item = items[index];
            const metrics = computeCoverFlowCardMetrics(offset, compact);
            const itemTitle = getTitle ? getTitle(item) : `#${index + 1}`;

            return (
              <div
                key={getKey(item, index)}
                className="cbt-coverflow-card absolute left-1/2 top-1/2"
                style={{
                  width: `min(${resolvedWidth}px, calc(100% - 48px))`,
                  zIndex: metrics.zIndex,
                  opacity: metrics.opacity,
                  transform: `translate3d(calc(-50% + ${metrics.translateX}px), -50%, ${metrics.translateZ}px) rotateY(${metrics.rotateY}deg) scale(${metrics.scale})`,
                  pointerEvents: metrics.opacity <= 0 ? "none" : "auto",
                }}
              >
                <div className="relative">
                  {renderCard(item, { isCenter: metrics.isCenter, index })}
                  {!metrics.isCenter && (
                    <button
                      type="button"
                      onClick={() => setActive(index)}
                      aria-label={t("Fokuskan {name}", { name: itemTitle })}
                      className="absolute inset-0 z-20 rounded-2xl cursor-pointer transition-opacity hover:opacity-100"
                      style={{
                        background: alpha(C.base.page, 18),
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Music-player-style Scrubber & Transport Footer */}
      <div
        className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3"
        style={{
          background: C.base.surfaceMuted,
          borderTop: `1px solid ${C.base.borderLight}`,
        }}
      >
        <div className="min-w-0 flex-1 basis-[180px]">
          {activeTitle ? (
            <div
              className="text-sm font-semibold truncate"
              style={{ color: C.base.text, fontFamily: "var(--font-display)" }}
              title={activeTitle}
            >
              {activeTitle}
            </div>
          ) : null}
          {activeSubtitle ? (
            <div className="text-xs truncate" style={{ color: C.base.textMuted }}>
              {activeSubtitle}
            </div>
          ) : (
            <div className="text-xs" style={{ color: C.base.textFaint }}>
              {t("Gunakan panah kiri/kanan atau klik kartu di samping")}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 w-full sm:w-auto sm:min-w-[260px]">
          <button
            type="button"
            onClick={() => setActive(safeIndex - 1)}
            disabled={safeIndex <= 0}
            aria-label={t("Sebelumnya")}
            className="w-8 h-8 rounded-lg flex items-center justify-center border disabled:opacity-35 cbt-row-hover shrink-0"
            style={{
              background: C.base.surface,
              borderColor: C.base.border,
              color: C.base.textBody,
            }}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          {items.length > 1 ? (
            <input
              type="range"
              min={0}
              max={items.length - 1}
              value={safeIndex}
              onChange={(e) => setActive(Number(e.target.value))}
              aria-label={t("Posisi Cover Flow")}
              className="cbt-coverflow-scrubber flex-1 min-w-[110px]"
              style={{
                background: `linear-gradient(to right, ${C.brand.main} 0%, ${C.brand.main} ${progressPct}%, ${C.base.surfaceSoft} ${progressPct}%, ${C.base.surfaceSoft} 100%)`,
              }}
            />
          ) : (
            <div className="flex-1 h-1.5 rounded-full" style={{ background: C.base.surfaceSoft }} />
          )}

          <button
            type="button"
            onClick={() => setActive(safeIndex + 1)}
            disabled={safeIndex >= items.length - 1}
            aria-label={t("Berikutnya")}
            className="w-8 h-8 rounded-lg flex items-center justify-center border disabled:opacity-35 cbt-row-hover shrink-0"
            style={{
              background: C.base.surface,
              borderColor: C.base.border,
              color: C.base.textBody,
            }}
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <span
            className="text-xs font-semibold tabular-nums shrink-0 min-w-[54px] text-right"
            style={{ color: C.base.textMuted, fontFamily: "var(--font-mono)" }}
          >
            {String(safeIndex + 1).padStart(2, "0")} / {String(items.length).padStart(2, "0")}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ── CollectionDockStage ─────────────────────────────────────────────────── */

export interface CollectionDockStageProps<T> {
  items: T[];
  getKey: (item: T, index: number) => string;
  renderStage: (item: T, index: number) => ReactNode;
  renderDockTile: (
    item: T,
    state: { isActive: boolean; isHovered: boolean; index: number },
  ) => ReactNode;
  activeIndex?: number;
  onActiveIndexChange?: (index: number) => void;
  getTileLabel?: (item: T, index: number) => string;
  dockTitle?: string;
}

export function CollectionDockStage<T>({
  items,
  getKey,
  renderStage,
  renderDockTile,
  activeIndex: controlledIndex,
  onActiveIndexChange,
  getTileLabel,
  dockTitle,
}: CollectionDockStageProps<T>) {
  const { t } = useI18n();
  const [internalIndex, setInternalIndex] = useState(0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const tileRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const isControlled = controlledIndex !== undefined;
  const safeIndex = clampIndex(isControlled ? controlledIndex : internalIndex, items.length);

  useEffect(() => {
    if (!isControlled && internalIndex !== safeIndex) {
      setInternalIndex(safeIndex);
    }
  }, [isControlled, internalIndex, safeIndex]);

  const setActive = useCallback(
    (next: number) => {
      const clamped = clampIndex(next, items.length);
      if (!isControlled) setInternalIndex(clamped);
      onActiveIndexChange?.(clamped);
      const target = tileRefs.current[clamped];
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
    },
    [isControlled, items.length, onActiveIndexChange],
  );

  if (items.length === 0) return null;

  const activeItem = items[safeIndex];

  return (
    <div className="space-y-4">
      {/* Focused Stage */}
      <div className="space-y-2.5">
        {items.length > 1 && (
          <div className="flex items-center justify-between gap-2 px-1">
            <span
              className="text-xs font-medium tabular-nums"
              style={{ color: C.base.textMuted }}
            >
              {dockTitle ? `${dockTitle} · ` : ""}
              {t("Item {current} dari {total}", { current: safeIndex + 1, total: items.length })}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActive(safeIndex - 1)}
                disabled={safeIndex <= 0}
                aria-label={t("Item sebelumnya")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border disabled:opacity-35 cbt-row-hover min-h-[32px]"
                style={{
                  background: C.base.surface,
                  borderColor: C.base.border,
                  color: C.base.textBody,
                }}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>{t("Sebelumnya")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActive(safeIndex + 1)}
                disabled={safeIndex >= items.length - 1}
                aria-label={t("Item berikutnya")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border disabled:opacity-35 cbt-row-hover min-h-[32px]"
                style={{
                  background: C.base.surface,
                  borderColor: C.base.border,
                  color: C.base.textBody,
                }}
              >
                <span>{t("Berikutnya")}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div>{renderStage(activeItem, safeIndex)}</div>
      </div>

      {/* Interactive Magnifying Dock Tray */}
      <div
        className="rounded-2xl px-3 pt-4 pb-2.5"
        style={{
          background: `linear-gradient(180deg, ${C.base.surfaceMuted} 0%, ${C.base.surfaceSoft} 100%)`,
          border: `1px solid ${C.base.border}`,
          boxShadow: S.inset,
        }}
        onMouseLeave={() => setHoveredIndex(null)}
      >
        <div
          role="listbox"
          aria-label={dockTitle ?? t("Dock Pilihan")}
          className="flex items-end gap-2.5 overflow-x-auto pt-3 pb-2 px-1"
        >
          {items.map((item, idx) => {
            const isActive = idx === safeIndex;
            const isHovered = hoveredIndex === idx;
            const metrics = computeDockTileMetrics(idx, hoveredIndex, safeIndex);
            const tileLabel = getTileLabel ? getTileLabel(item, idx) : `#${idx + 1}`;

            return (
              <button
                key={getKey(item, idx)}
                ref={(el) => {
                  tileRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={isActive}
                aria-label={tileLabel}
                onClick={() => setActive(idx)}
                onMouseEnter={() => setHoveredIndex(idx)}
                onFocus={() => setHoveredIndex(idx)}
                onBlur={() => setHoveredIndex(null)}
                className="cbt-dock-tile relative shrink-0 text-left rounded-xl p-2.5 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                style={{
                  width: 172,
                  background: isActive ? C.base.surfaceElevated : C.base.surface,
                  border: `1px solid ${isActive ? C.brand.main : C.base.border}`,
                  boxShadow: isActive ? `0 0 0 2px ${alpha(C.brand.main, 20)}, ${S.cardHover}` : S.control,
                  transform: `translateY(${metrics.translateY}px) scale(${metrics.scale})`,
                  zIndex: metrics.zIndex,
                }}
              >
                {renderDockTile(item, { isActive, isHovered, index: idx })}
                <span
                  aria-hidden="true"
                  className="block mx-auto mt-2 rounded-full transition-all"
                  style={{
                    width: isActive ? 18 : 5,
                    height: 3.5,
                    background: isActive ? C.brand.main : "transparent",
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
