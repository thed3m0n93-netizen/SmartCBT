import React from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  HelpCircle,
  LayoutDashboard,
  RotateCcw,
  RotateCw,
  Swords,
  UserCog,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PlayerRole, SchoolPhase } from './schoolMap';
import {
  getRankTitle,
  ROLE_LABELS,
  type ChessChallengeInvite,
  type GameToast,
  type HudStats,
  type NearbyInteraction,
  type SoccerMatchSnapshot,
  type SoccerTeam,
} from './types';

interface ToastStackProps {
  toasts: GameToast[];
  onDismiss: (id: number) => void;
  compact?: boolean;
}

const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss, compact = false }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className={
        compact
          ? 'w-full flex flex-col gap-1 pointer-events-auto'
          : 'w-64 flex flex-col items-end gap-1.5'
      }
    >
      {toasts.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onDismiss(item.id)}
          className={`w-full text-left rounded-lg font-medium shadow-lg border flex items-center transition-opacity ${
            compact ? 'px-2.5 py-1.5 text-[11px] gap-1.5' : 'px-3 py-2 text-xs gap-2'
          } ${
            item.tone === 'ok'
              ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
              : item.tone === 'warn'
              ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
              : 'bg-slate-900/95 border-sky-500/50 text-sky-100'
          }`}
        >
          {item.tone === 'ok' ? (
            <CheckCircle2
              className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} shrink-0 text-emerald-400`}
            />
          ) : item.tone === 'warn' ? (
            <AlertTriangle
              className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} shrink-0 text-rose-400`}
            />
          ) : (
            <Bell className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} shrink-0 text-sky-400`} />
          )}
          <span className="flex-1 leading-snug break-words">{item.text}</span>
          <X className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0 opacity-60`} />
        </button>
      ))}
    </div>
  );
};

interface GameHudProps {
  selfId: string | null;
  playerName: string;
  playerRole: PlayerRole;
  onlineCount: number;
  hudStats: HudStats;
  phase: SchoolPhase;
  phaseTimer: number;
  zoneName: string;
  lobbyLabel: string | null;
  toasts: GameToast[];
  onDismissToast: (id: number) => void;
  isTouch: boolean;
  muted: boolean;
  showControls: boolean;
  nearbyAction: NearbyInteraction | null;
  minimapRef: React.RefObject<HTMLCanvasElement | null>;
  soccerState: SoccerMatchSnapshot | null;
  challengeInvite: ChessChallengeInvite | null;
  onAcceptChallenge: (invite: ChessChallengeInvite) => void;
  onDismissChallenge: () => void;
  onJoinSoccerTeam: (team: SoccerTeam) => void;
  onKickSoccer: () => void;
  onResetSoccer: () => void;
  onOpenChess: () => void;
  onAdjustZoom: (delta: number) => void;
  onRotateCamera: () => void;
  onToggleMute: () => void;
  onToggleControls: () => void;
  onCloseControls: () => void;
  onOpenStudy: () => void;
  onOpenCustomizer: () => void;
  onInteract: () => void;
  onExitToLobby?: () => void;
  onExitToDashboard?: () => void;
}

export const GameHud: React.FC<GameHudProps> = ({
  selfId,
  playerName,
  playerRole,
  onlineCount,
  hudStats,
  phase,
  phaseTimer,
  zoneName,
  lobbyLabel,
  toasts,
  onDismissToast,
  isTouch,
  muted,
  showControls,
  nearbyAction,
  minimapRef,
  soccerState,
  challengeInvite,
  onAcceptChallenge,
  onDismissChallenge,
  onJoinSoccerTeam,
  onKickSoccer,
  onResetSoccer,
  onOpenChess,
  onAdjustZoom,
  onRotateCamera,
  onToggleMute,
  onToggleControls,
  onCloseControls,
  onOpenStudy,
  onOpenCustomizer,
  onInteract,
  onExitToLobby,
  onExitToDashboard,
}) => {
  const rankTitle = getRankTitle(hudStats.xp);
  const phaseColor =
    phase.accent === '#2563eb'
      ? '#60a5fa'
      : phase.accent === '#059669'
      ? '#34d399'
      : '#fbbf24';

  const mySoccerTeam = selfId && soccerState ? soccerState.teams[selfId] ?? null : null;
  const inSoccerZone = zoneName === 'Lapangan Sepak Bola';
  const showSoccerBar =
    Boolean(soccerState) &&
    (inSoccerZone ||
      mySoccerTeam !== null ||
      (soccerState?.scoreRed ?? 0) > 0 ||
      (soccerState?.scoreBlue ?? 0) > 0);

  return (
    <>
      {/* Desktop / Tablet Top-Left: Player Stats */}
      <div className="hidden md:block pointer-events-auto fixed top-3.5 left-3.5 w-60 bg-slate-900/94 border border-slate-700/80 rounded-xl p-3.5 shadow-lg">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-display font-bold text-sm text-slate-50 truncate">
            {playerName}
          </span>
          <span className="text-xs text-sky-400 shrink-0">{ROLE_LABELS[playerRole]}</span>
        </div>
        <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-1.5">
          <span>{rankTitle}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-num">{onlineCount} Online</span>
        </div>

        <div className="mt-2.5">
          <div className="flex justify-between text-xs text-slate-300 mb-1">
            <span>Energi Lari</span>
            <span className="font-mono-num">{hudStats.energy}%</span>
          </div>
          <div className="w-full h-1.5 bg-slate-800 rounded-sm overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-150"
              style={{ width: `${hudStats.energy}%` }}
            />
          </div>
        </div>

        <div className="mt-2.5 pt-2 border-t border-slate-800 flex items-center justify-between text-xs">
          <div>
            <span className="text-slate-400 block">Pengetahuan</span>
            <span className="font-mono-num font-bold text-slate-100">{hudStats.xp} XP</span>
          </div>
          <div className="text-right">
            <span className="text-slate-400 block">Uang Saku</span>
            <span className="font-mono-num font-bold text-emerald-400">
              Rp {hudStats.money.toLocaleString('id-ID')}
            </span>
          </div>
        </div>
      </div>

      {/* Desktop / Tablet Top-Center: Schedule & Current Zone + Optional Soccer Scoreboard */}
      <div className="hidden md:flex flex-col items-center gap-2 fixed top-3.5 left-1/2 -translate-x-1/2 pointer-events-none">
        <div className="pointer-events-auto bg-slate-900/94 border border-slate-700/80 rounded-xl px-5 py-2 text-center shadow-lg min-w-[240px]">
          <div className="flex items-center justify-center gap-2 text-xs font-medium text-slate-300">
            <span className="font-semibold" style={{ color: phaseColor }}>
              {phase.name}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num text-slate-200">{phaseTimer}s</span>
          </div>
          <div className="font-display font-bold text-sm text-slate-50 mt-0.5 whitespace-nowrap">
            {zoneName}
          </div>
          {lobbyLabel && (
            <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-amber-300/90 bg-amber-500/10 border border-amber-500/30 rounded px-1.5 py-0.5">
              🏫 Lobi {lobbyLabel}
            </div>
          )}
        </div>

        {showSoccerBar && soccerState && (
          <div className="pointer-events-auto bg-slate-900/95 border border-emerald-500/45 rounded-xl px-3.5 py-2 shadow-xl flex items-center gap-3 text-xs">
            <div className="flex items-center gap-2 font-bold">
              <span className="px-2 py-0.5 rounded bg-rose-600/30 border border-rose-500/50 text-rose-200">
                Merah {soccerState.scoreRed}
              </span>
              <span className="text-slate-400 font-mono-num text-[11px]">
                {soccerState.timeLeft}s
              </span>
              <span className="px-2 py-0.5 rounded bg-sky-600/30 border border-sky-500/50 text-sky-200">
                {soccerState.scoreBlue} Biru
              </span>
            </div>

            <div className="flex items-center gap-1 border-l border-slate-700 pl-2.5">
              <button
                type="button"
                onClick={() => onJoinSoccerTeam(mySoccerTeam === 'red' ? 'spectate' : 'red')}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  mySoccerTeam === 'red'
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-800 text-rose-300 hover:bg-slate-700'
                }`}
              >
                {mySoccerTeam === 'red' ? '✓ Merah' : 'Tim Merah'}
              </button>
              <button
                type="button"
                onClick={() => onJoinSoccerTeam(mySoccerTeam === 'blue' ? 'spectate' : 'blue')}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  mySoccerTeam === 'blue'
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-800 text-sky-300 hover:bg-slate-700'
                }`}
              >
                {mySoccerTeam === 'blue' ? '✓ Biru' : 'Tim Biru'}
              </button>
              {inSoccerZone && (
                <>
                  <button
                    type="button"
                    onClick={onKickSoccer}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
                  >
                    ⚽ Tendang
                  </button>
                  <button
                    type="button"
                    onClick={onResetSoccer}
                    title="Kembalikan bola ke tengah lapangan"
                    className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {challengeInvite && (
          <div className="pointer-events-auto bg-slate-900/98 border border-amber-400/70 rounded-xl px-4 py-2.5 shadow-2xl flex items-center gap-3 text-xs">
            <Swords className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-slate-100">
              <strong>{challengeInvite.fromName}</strong> mengajak duel catur di{' '}
              <strong>Meja {challengeInvite.tableId}</strong>!
            </span>
            <button
              type="button"
              onClick={() => onAcceptChallenge(challengeInvite)}
              className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
            >
              Terima
            </button>
            <button
              type="button"
              onClick={onDismissChallenge}
              className="p-1 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Mobile Unified Top HUD Row */}
      <div className="md:hidden fixed top-2.5 inset-x-2.5 flex items-start justify-between gap-2 pointer-events-none">
        <div className="flex flex-col items-start gap-1.5 min-w-0 max-w-[54vw]">
          <div className="pointer-events-auto w-full bg-slate-900/94 border border-slate-700/80 rounded-xl p-2.5 shadow-lg">
            <div className="flex items-baseline justify-between gap-1.5">
              <span className="font-display font-bold text-xs text-slate-50 truncate">
                {playerName}
              </span>
              <span className="text-[10px] text-sky-400 shrink-0">{onlineCount} Online</span>
            </div>
            <div className="mt-1.5 w-full h-1.5 bg-slate-800 rounded-sm overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-150"
                style={{ width: `${hudStats.energy}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px]">
              <span className="font-mono-num font-bold text-slate-100">{hudStats.xp} XP</span>
              <span className="font-mono-num font-bold text-emerald-400">
                Rp {hudStats.money.toLocaleString('id-ID')}
              </span>
            </div>
            <div className="mt-1.5 pt-1.5 border-t border-slate-800/90 text-[10px] leading-tight">
              <div className="flex items-center gap-1 text-slate-300 truncate">
                <span className="font-semibold" style={{ color: phaseColor }}>
                  {phase.name}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">{phaseTimer}s</span>
              </div>
              <div className="text-slate-100 font-semibold truncate mt-0.5">{zoneName}</div>
              {lobbyLabel && (
                <div className="text-amber-300/90 font-semibold truncate mt-0.5">
                  🏫 {lobbyLabel}
                </div>
              )}
            </div>
          </div>

          {showSoccerBar && soccerState && (
            <div className="pointer-events-auto w-full bg-slate-900/95 border border-emerald-500/45 rounded-xl p-2 text-[10px] space-y-1.5 shadow-lg">
              <div className="flex items-center justify-between font-bold">
                <span className="text-rose-300">Merah {soccerState.scoreRed}</span>
                <span className="text-slate-400 font-mono">{soccerState.timeLeft}s</span>
                <span className="text-sky-300">{soccerState.scoreBlue} Biru</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onJoinSoccerTeam(mySoccerTeam === 'red' ? 'spectate' : 'red')}
                  className={`flex-1 py-1 rounded font-semibold ${
                    mySoccerTeam === 'red' ? 'bg-rose-600 text-white' : 'bg-slate-800 text-rose-300'
                  }`}
                >
                  Merah
                </button>
                <button
                  type="button"
                  onClick={() => onJoinSoccerTeam(mySoccerTeam === 'blue' ? 'spectate' : 'blue')}
                  className={`flex-1 py-1 rounded font-semibold ${
                    mySoccerTeam === 'blue' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-sky-300'
                  }`}
                >
                  Biru
                </button>
                {inSoccerZone && (
                  <button
                    type="button"
                    onClick={onKickSoccer}
                    className="px-2 py-1 rounded bg-emerald-600 text-white font-bold"
                  >
                    ⚽
                  </button>
                )}
              </div>
            </div>
          )}

          {challengeInvite && (
            <div className="pointer-events-auto w-full bg-slate-900/96 border border-amber-400/70 rounded-xl p-2 text-[11px] space-y-1.5 shadow-xl">
              <div className="text-amber-200 font-semibold">
                ♟️ {challengeInvite.fromName} mengajak catur (Meja {challengeInvite.tableId})
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => onAcceptChallenge(challengeInvite)}
                  className="flex-1 py-1 rounded bg-amber-500 text-slate-950 font-bold"
                >
                  Terima
                </button>
                <button
                  type="button"
                  onClick={onDismissChallenge}
                  className="px-2 py-1 rounded bg-slate-800 text-slate-300"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          <ToastStack toasts={toasts} onDismiss={onDismissToast} compact />
        </div>

        <div className="pointer-events-auto flex flex-col items-end gap-1.5 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenCustomizer}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-sky-500/50 bg-sky-950/90 text-sky-200 hover:text-white hover:bg-sky-900 transition-colors cursor-pointer"
              title="Ganti karakter & seragam"
            >
              <UserCog className="w-3 h-3" />
              <span>Karakter</span>
            </button>
            {onExitToLobby && (
              <button
                type="button"
                onClick={onExitToLobby}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-700/80 bg-slate-900/94 text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Kembali ke lobby"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Lobby</span>
              </button>
            )}
            {onExitToDashboard && (
              <button
                type="button"
                onClick={onExitToDashboard}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-700/80 bg-slate-900/94 text-slate-200 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Kembali ke Dashboard Mode Biasa"
              >
                <LayoutDashboard className="w-3 h-3" />
                <span>Mode Biasa</span>
              </button>
            )}
          </div>

          <div className="bg-slate-900/94 border border-slate-700/80 rounded-xl p-1 flex items-center gap-0.5 shadow-lg">
            <button
              type="button"
              onClick={() => onAdjustZoom(-0.15)}
              title="Perkecil kamera"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onAdjustZoom(0.15)}
              title="Perbesar kamera"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRotateCamera}
              title="Putar kamera 3D 90°"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              title={muted ? 'Nyalakan suara' : 'Bisukan suara'}
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onToggleControls}
              title="Panduan kontrol"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenChess}
              className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 border border-amber-400/50 text-white font-semibold text-xs shadow-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              ♟️ Catur
            </button>
            <button
              type="button"
              onClick={onOpenStudy}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 border border-emerald-400/50 text-white font-semibold text-xs shadow-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              📚 Modul
            </button>
          </div>
        </div>
      </div>

      {/* Desktop / Tablet Top-Right Dock */}
      <div className="hidden md:flex pointer-events-auto fixed top-3.5 right-3.5 flex-col items-end gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenCustomizer}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-sky-500/50 bg-sky-950/92 text-sky-200 hover:text-white hover:bg-sky-900 transition-colors cursor-pointer"
            title="Ganti karakter & personalisasi 3D"
          >
            <UserCog className="w-3 h-3" />
            <span>Karakter</span>
          </button>
          {onExitToLobby && (
            <button
              type="button"
              onClick={onExitToLobby}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-700/80 bg-slate-900/94 text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              title="Kembali ke lobby"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Lobby</span>
            </button>
          )}
          {onExitToDashboard && (
            <button
              type="button"
              onClick={onExitToDashboard}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-700/80 bg-slate-900/94 text-slate-200 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              title="Kembali ke Dashboard Mode Biasa"
            >
              <LayoutDashboard className="w-3 h-3" />
              <span>Mode Biasa</span>
            </button>
          )}
        </div>

        <div className="bg-slate-900/94 border border-slate-700/80 rounded-xl p-2 shadow-lg">
          {!isTouch && (
            <canvas
              ref={minimapRef}
              width={128}
              height={128}
              className="block rounded-md border border-slate-800 bg-slate-950"
            />
          )}
          <div className="mt-1.5 flex items-center justify-between gap-0.5">
            <button
              type="button"
              onClick={() => onAdjustZoom(-0.15)}
              title="Perkecil kamera"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onAdjustZoom(0.15)}
              title="Perbesar kamera"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onRotateCamera}
              title="Putar kamera 3D 90° [Q]"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              title={muted ? 'Nyalakan suara' : 'Bisukan suara'}
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onToggleControls}
              title="Panduan kontrol"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showControls && (
          <div className="w-60 bg-slate-900/96 border border-slate-700/80 rounded-xl p-3 text-xs text-slate-300 space-y-1 shadow-xl">
            <div className="font-semibold text-slate-100 mb-1">Panduan Kontrol 3D</div>
            <div>WASD / Panah / Klik — Jalan</div>
            <div>Q — Putar Sudut Kamera 90°</div>
            <div>Shift — Lari Cepat</div>
            <div>Spasi — Lompat</div>
            <div>E — Interaksi / Catur / Tendang Bola</div>
            <div>1–6 — Emote Cepat</div>
            <div>Enter — Buka Live Chat</div>
            <div>Scroll Mouse — Zoom Kamera</div>
          </div>
        )}

        <ToastStack toasts={toasts} onDismiss={onDismissToast} />
      </div>

      {/* Mobile Controls Guide Popover */}
      {showControls && (
        <div className="md:hidden pointer-events-auto fixed top-36 right-2.5 w-56 bg-slate-900/96 border border-slate-700/80 rounded-xl p-3 text-xs text-slate-300 space-y-1 shadow-xl z-30">
          <div className="flex items-center justify-between mb-1">
            <span className="font-semibold text-slate-100">Panduan Kontrol</span>
            <button
              type="button"
              onClick={onCloseControls}
              className="text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div>Joystick — Jalan</div>
          <div>Sprint / Lompat — Tombol kanan</div>
          <div>Aksi [E] — Catur / Tendang Bola</div>
        </div>
      )}

      {/* Contextual Interact Button */}
      {nearbyAction && (
        <button
          type="button"
          onClick={onInteract}
          className="pointer-events-auto fixed bottom-24 left-1/2 -translate-x-1/2 px-5 py-2.5 min-h-[44px] rounded-lg bg-sky-600 hover:bg-sky-500 border border-sky-400/50 text-white font-semibold text-sm shadow-xl transition-colors cursor-pointer whitespace-nowrap"
        >
          {nearbyAction.label}
        </button>
      )}

      {/* Desktop Bottom-Right Dock: Arena Catur & Modul & Tugas */}
      {!isTouch && (
        <div className="hidden md:flex items-center gap-2 pointer-events-auto fixed bottom-3.5 right-3.5">
          <button
            type="button"
            onClick={onOpenChess}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 border border-amber-400/50 text-white font-semibold text-sm shadow-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            ♟️ Arena Catur
          </button>
          <button
            type="button"
            onClick={onOpenStudy}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 border border-emerald-400/50 text-white font-semibold text-sm shadow-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            📚 Modul &amp; Tugas
          </button>
        </div>
      )}
    </>
  );
};

