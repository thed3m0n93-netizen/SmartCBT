import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, LayoutDashboard, X } from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { apiFetch } from '../../lib/api';
import {
  CharacterCustomizerFields,
  CharacterPreview,
  DEFAULT_CHARACTER_CONFIG,
  sanitizeCharacterConfig,
} from './CharacterCustomizer';
import { GameChatPanel, type OnlinePeerItem } from './GameChatPanel';
import { ChessDuelModal } from './ChessDuelModal';
import { GameHud } from './GameHud';
import { Gamepad, type VirtualDirection } from './Gamepad';
import { canMoveTo, clampWorldCoord, getNearbyInteraction } from './interactions';
import {
  type ChatBubble,
  type EmoteEffect,
  type MoveTarget,
  type RenderPlayer,
  type WorldEffect,
} from './isoRenderer';
import { LearningHub } from './LearningHub';
import { LoginScreen } from './LoginScreen';
import { QuizModal } from './QuizModal';
import {
  QUIZ_BANK,
  SCHEDULES,
  buildSchoolMap,
  getZoneName,
  type PlayerRole,
  type QuizQuestion,
  type SchoolPhase,
} from './schoolMap';
import { soundFX } from './sound';
import { screenInputToWorldDelta, worldDeltaToDirection } from './three/isoMath';
import { NusantaraViewport3D } from './three/NusantaraViewport3D';
import {
  QUICK_EMOTES,
  type CharacterConfig,
  type ChatMessage,
  type ChessChallengeInvite,
  type ChessTableSnapshot,
  type GameState,
  type HudStats,
  type NearbyInteraction,
  type SoccerBallSnapshot,
  type SoccerMatchSnapshot,
} from './types';
import { useGameToasts } from './useGameToasts';
import { useNusantaraSocket } from './useNusantaraSocket';

function appearanceStorageKey(userId?: string | null): string {
  return `smartcbt:nusantara-appearance:${userId || 'anon'}`;
}

function readCachedAppearance(userId?: string | null): CharacterConfig | null {
  try {
    const raw = localStorage.getItem(appearanceStorageKey(userId));
    if (!raw) return null;
    return sanitizeCharacterConfig(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeCachedAppearance(userId: string | null | undefined, config: CharacterConfig): void {
  try {
    localStorage.setItem(appearanceStorageKey(userId), JSON.stringify(config));
  } catch {
    /* ignore storage errors */
  }
}

export interface GameNusantaraProps {
  onExitToLobby?: () => void;
  onExitToDashboard?: () => void;
}

export default function GameNusantara({ onExitToLobby, onExitToDashboard }: GameNusantaraProps) {
  const schoolMap = useMemo(() => buildSchoolMap(), []);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);

  // Mutable simulation refs for smooth 60fps 3D loop
  const playersRef = useRef<Record<string, RenderPlayer>>({});
  const selfIdRef = useRef<string | null>(null);
  const keysRef = useRef<Record<string, boolean>>({});
  const zoomRef = useRef<number>(1.05);
  const quarterTurnsRef = useRef<number>(0);
  const jumpRef = useRef<{ active: boolean; vel: number; height: number }>({
    active: false,
    vel: 0,
    height: 0,
  });
  const energyRef = useRef<number>(100);
  const lastEmitRef = useRef<number>(0);
  const lastHudSyncRef = useRef<number>(0);
  const chatBubblesRef = useRef<Record<string, ChatBubble>>({});
  const emotesRef = useRef<Record<string, EmoteEffect>>({});
  const worldEffectsRef = useRef<WorldEffect[]>([]);
  const moveTargetRef = useRef<MoveTarget | null>(null);
  const soccerBallRef = useRef<SoccerBallSnapshot | null>(null);
  const phaseRef = useRef<SchoolPhase>(SCHEDULES[0]);
  const chatOpenRef = useRef<boolean>(true);

  const { user: authUser } = useAuth();
  const isTouch =
    typeof window !== 'undefined' &&
    (!!window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);

  const [gameState, setGameState] = useState<GameState>('TITLE_MENU');
  const [connecting, setConnecting] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState('Siswa01');
  const [playerRole, setPlayerRole] = useState<PlayerRole>('sma');
  const [lobbyLabel, setLobbyLabel] = useState<string | null>(null);
  const [studyOpen, setStudyOpen] = useState(false);
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [chessOpen, setChessOpen] = useState(false);
  const [chessTableId, setChessTableId] = useState(1);
  const [chessTables, setChessTables] = useState<ChessTableSnapshot[]>([]);
  const [chessInvite, setChessInvite] = useState<ChessChallengeInvite | null>(null);
  const [soccerState, setSoccerState] = useState<SoccerMatchSnapshot | null>(null);
  const [onlinePeers, setOnlinePeers] = useState<OnlinePeerItem[]>([]);
  const [savedCharacter, setSavedCharacter] = useState<CharacterConfig | null>(() =>
    readCachedAppearance(authUser?.id)
  );
  const [activeCharacter, setActiveCharacter] = useState<CharacterConfig>(
    () => readCachedAppearance(authUser?.id) ?? DEFAULT_CHARACTER_CONFIG
  );
  const [draftCharacter, setDraftCharacter] = useState<CharacterConfig>(DEFAULT_CHARACTER_CONFIG);
  const [chatOpen, setChatOpen] = useState(!isTouch);
  chatOpenRef.current = chatOpen;
  const [unreadChat, setUnreadChat] = useState(0);
  const [hudStats, setHudStats] = useState<HudStats>({ xp: 0, money: 10000, energy: 100 });
  const [onlineCount, setOnlineCount] = useState(1);
  const [phase, setPhase] = useState<SchoolPhase>(SCHEDULES[0]);
  const [phaseTimer, setPhaseTimer] = useState(SCHEDULES[0].duration);
  const [zoneName, setZoneName] = useState('Taman & Gerbang Sekolah');
  const [nearbyAction, setNearbyAction] = useState<NearbyInteraction | null>(null);
  const [chatLog, setChatLog] = useState<ChatMessage[]>([]);
  const [muted, setMuted] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [activeQuiz, setActiveQuiz] = useState<QuizQuestion | null>(null);

  const { toasts, triggerToast, dismissToast } = useGameToasts();

  useEffect(() => {
    document.body.dataset.state = gameState === 'PLAYING' ? 'playing' : 'title';
    return () => {
      delete document.body.dataset.state;
    };
  }, [gameState]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<
      Partial<CharacterConfig> & {
        hasSaved?: boolean;
      }
    >('/api/game/nusantara/appearance')
      .then((res) => {
        if (cancelled || !res?.hasSaved) return;
        const clean = sanitizeCharacterConfig(res);
        setSavedCharacter(clean);
        writeCachedAppearance(authUser?.id, clean);
      })
      .catch(() => {
        /* fallback to cached/default appearance */
      });
    return () => {
      cancelled = true;
    };
  }, [authUser?.id]);

  const appendChat = useCallback((msg: ChatMessage, markUnread = false) => {
    setChatLog((prev) => [...prev.slice(-55), msg]);
    if (markUnread && !chatOpenRef.current) {
      setUnreadChat((u) => u + 1);
    }
  }, []);

  const handleToggleChat = useCallback((open: boolean) => {
    setChatOpen(open);
    if (open) setUnreadChat(0);
  }, []);

  const {
    joinGame,
    updateAppearance,
    emitMove,
    sendChat,
    sendEmote,
    sendInteract,
    sendQuizAnswer,
    joinChessTable,
    startChessBot,
    sendChessMove,
    resignChess,
    rematchChess,
    leaveChessTable,
    challengeChess,
    joinSoccerTeam,
    kickSoccerBall,
    resetSoccerBall,
  } = useNusantaraSocket({
    playersRef,
    selfIdRef,
    energyRef,
    chatBubblesRef,
    emotesRef,
    worldEffectsRef,
    moveTargetRef,
    soccerBallRef,
    phaseRef,
    onInitSuccess: (data) => {
      setPlayerName(data.playerName);
      setPlayerRole(data.playerRole);
      setActiveCharacter(data.cosmetics);
      setSavedCharacter(data.cosmetics);
      writeCachedAppearance(authUser?.id, data.cosmetics);
      setOnlineCount(data.onlineCount);
      setLobbyLabel(data.lobbyLabel);
      setHudStats(data.hudStats);
      setPhase(data.phase);
      setPhaseTimer(data.timer);
      setChatLog(data.chatHistory.slice(-55));
      setChessTables(data.chessTables);
      if (data.soccerState) setSoccerState(data.soccerState);
      setConnecting(false);
      setConnError(null);
      setGameState('PLAYING');
    },
    onSelfAppearanceChange: (cosmetics) => {
      setPlayerRole(cosmetics.role);
      setActiveCharacter(cosmetics);
      setSavedCharacter(cosmetics);
      writeCachedAppearance(authUser?.id, cosmetics);
    },
    onOnlineCountChange: setOnlineCount,
    onPhaseChange: (nextPhase, timer) => {
      setPhase(nextPhase);
      setPhaseTimer(timer);
    },
    onStatsUpdate: (stats) => {
      setHudStats((prev) => ({ ...prev, xp: stats.xp, money: stats.money }));
    },
    onAppendChat: appendChat,
    onChessTablesUpdate: setChessTables,
    onChessChallenge: (invite) => {
      setChessInvite(invite);
    },
    onSoccerStateUpdate: setSoccerState,
    onTriggerToast: triggerToast,
    onQuizClose: () => setActiveQuiz(null),
    onConnectionState: (isConn, err) => {
      setConnecting(isConn);
      setConnError(err);
    },
  });

  const applyVirtualDirection = useCallback((dir: VirtualDirection | null) => {
    const k = keysRef.current;
    k['w'] = !!dir?.up;
    k['s'] = !!dir?.down;
    k['a'] = !!dir?.left;
    k['d'] = !!dir?.right;
    if (dir && (dir.up || dir.down || dir.left || dir.right)) moveTargetRef.current = null;
  }, []);

  const virtualJump = useCallback(() => {
    if (jumpRef.current.active) return;
    jumpRef.current.active = true;
    jumpRef.current.vel = 6.6;
    const sid = selfIdRef.current;
    const me = sid ? playersRef.current[sid] : null;
    if (me) me.sitting = false;
    soundFX.playJump();
  }, []);

  const virtualSprint = useCallback((active: boolean) => {
    keysRef.current['shift'] = active;
  }, []);

  const rotateCamera = useCallback(() => {
    quarterTurnsRef.current = (quarterTurnsRef.current + 1) % 4;
  }, []);

  const handleKickSoccer = useCallback(() => {
    const id = selfIdRef.current;
    const p = id ? playersRef.current[id] : null;
    if (!p) return;
    const ball = soccerBallRef.current;
    let dx = 0;
    let dy = 0;
    if (ball) {
      dx = ball.wx - p.wx;
      dy = ball.wy - p.wy;
    }
    if (Math.hypot(dx, dy) < 0.15) {
      dx = p.dir === 'e' ? 1 : p.dir === 'w' ? -1 : 0;
      dy = p.dir === 's' ? 1 : p.dir === 'n' ? -1 : 0;
    }
    kickSoccerBall(dx, dy, p.sprinting ? 13 : 10.8);
    soundFX.playInteract(true);
  }, [kickSoccerBall]);

  const performInteraction = useCallback(() => {
    const id = selfIdRef.current;
    if (!id) return;
    const p = playersRef.current[id];
    if (!p) return;

    const act = getNearbyInteraction(schoolMap, p);
    if (!act) return;

    if (act.type === 'chess') {
      setChessTableId(act.tableId ?? 1);
      setChessOpen(true);
      soundFX.playInteract(true);
    } else if (act.type === 'soccer_kick') {
      handleKickSoccer();
    } else if (act.type === 'sit' && act.tx !== undefined && act.ty !== undefined) {
      p.sitting = !p.sitting;
      if (p.sitting) {
        p.wx = act.tx;
        p.wy = act.ty;
        p.renderWx = act.tx;
        p.renderWy = act.ty;
        moveTargetRef.current = null;
      }
      emitMove({
        wx: p.wx,
        wy: p.wy,
        dir: p.dir,
        moving: false,
        sprinting: false,
        sitting: p.sitting,
        jumpOffset: p.jumpOffset,
      });
      soundFX.playInteract(true);
    } else if (act.type === 'quiz') {
      const randomQ = QUIZ_BANK[Math.floor(Math.random() * QUIZ_BANK.length)];
      setActiveQuiz(randomQ);
      soundFX.playInteract(true);
    } else if (act.type === 'buy_food') {
      if (hudStats.money < 2000) {
        triggerToast('Uang saku belum cukup (butuh Rp 2.000).', 'warn');
        soundFX.playInteract(false);
        return;
      }
      energyRef.current = 100;
      setHudStats((prev) => ({ ...prev, energy: 100 }));
      sendInteract('buy_food');
      soundFX.playInteract(true);
      triggerToast('Energi kembali 100%!', 'ok');
    } else if (act.type === 'read') {
      sendInteract('read');
      sendEmote('📖');
      soundFX.playInteract(true);
      triggerToast('Membaca buku · +15 XP & Rp 250', 'ok');
      setStudyOpen(true);
    } else if (act.type === 'salute') {
      sendEmote('🫡');
      soundFX.playInteract(true);
      triggerToast('Hormat grak!', 'info');
    } else if (act.type === 'locker') {
      sendInteract('locker');
      soundFX.playInteract(true);
      triggerToast('Loker rapi · Menemukan uang koin Rp 100!', 'ok');
    } else if (act.type === 'basketball') {
      sendInteract('basketball');
    }
  }, [emitMove, handleKickSoccer, hudStats.money, schoolMap, sendEmote, sendInteract, triggerToast]);

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement === chatInputRef.current) {
        if (e.key === 'Escape') chatInputRef.current?.blur();
        return;
      }

      if (activeQuiz || studyOpen || customizerOpen || chessOpen) {
        if (e.key === 'Escape') {
          setActiveQuiz(null);
          setStudyOpen(false);
          setCustomizerOpen(false);
          setChessOpen(false);
        }
        return;
      }

      if (gameState !== 'PLAYING' || !selfIdRef.current) return;

      if (e.key === 'Enter') {
        e.preventDefault();
        handleToggleChat(true);
        setTimeout(() => chatInputRef.current?.focus(), 20);
        return;
      }

      const lower = e.key.toLowerCase();
      keysRef.current[lower] = true;

      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(lower)) {
        moveTargetRef.current = null;
      }

      if (e.code === 'Space' && !jumpRef.current.active) {
        e.preventDefault();
        jumpRef.current.active = true;
        jumpRef.current.vel = 6.6;
        const me = playersRef.current[selfIdRef.current];
        if (me) me.sitting = false;
        soundFX.playJump();
      }

      if (lower === 'e') performInteraction();
      if (lower === 'q') rotateCamera();

      const foundEmote = QUICK_EMOTES.find((item) => item.key === e.key);
      if (foundEmote) sendEmote(foundEmote.emoji);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.key.toLowerCase()] = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    activeQuiz,
    chessOpen,
    customizerOpen,
    gameState,
    handleToggleChat,
    performInteraction,
    rotateCamera,
    sendEmote,
    studyOpen,
  ]);

  // Per-frame Simulation Step called by NusantaraViewport3D's loop
  const handleSimulateStep = useCallback(
    (dt: number, now: number) => {
      const selfId = selfIdRef.current;
      const me = selfId ? playersRef.current[selfId] : null;

      if (me && gameState === 'PLAYING') {
        let screenDx = 0;
        let screenDy = 0;
        const k = keysRef.current;
        if (k['w'] || k['arrowup']) screenDy -= 1;
        if (k['s'] || k['arrowdown']) screenDy += 1;
        if (k['a'] || k['arrowleft']) screenDx -= 1;
        if (k['d'] || k['arrowright']) screenDx += 1;

        let { wx: moveWx, wy: moveWy } = screenInputToWorldDelta(
          screenDx,
          screenDy,
          quarterTurnsRef.current
        );

        if (moveWx === 0 && moveWy === 0 && moveTargetRef.current) {
          const dx = moveTargetRef.current.wx - me.wx;
          const dy = moveTargetRef.current.wy - me.wy;
          if (Math.hypot(dx, dy) < 0.14) {
            moveTargetRef.current = null;
          } else {
            moveWx = dx;
            moveWy = dy;
          }
        }

        const isMoving = Math.abs(moveWx) > 1e-4 || Math.abs(moveWy) > 1e-4;
        const wantsSprint = Boolean(k['shift']) && energyRef.current > 5 && isMoving;

        energyRef.current = wantsSprint
          ? Math.max(0, energyRef.current - 22 * dt)
          : Math.min(100, energyRef.current + (me.sitting ? 18 : 7) * dt);

        if (isMoving) {
          me.sitting = false;
          const len = Math.hypot(moveWx, moveWy);
          const speed = wantsSprint ? 6.2 : 3.7;
          const vx = (moveWx / len) * speed * dt;
          const vy = (moveWy / len) * speed * dt;

          const movedX = canMoveTo(schoolMap, me.wx + vx, me.wy);
          if (movedX) me.wx += vx;
          const movedY = canMoveTo(schoolMap, me.wx, me.wy + vy);
          if (movedY) me.wy += vy;

          if (!movedX && !movedY && moveTargetRef.current) moveTargetRef.current = null;

          me.dir = worldDeltaToDirection(moveWx, moveWy, me.dir);
        }

        if (jumpRef.current.active) {
          jumpRef.current.height += jumpRef.current.vel * 4.5 * dt;
          jumpRef.current.vel -= 22 * dt;
          if (jumpRef.current.height <= 0) {
            jumpRef.current.height = 0;
            jumpRef.current.active = false;
            jumpRef.current.vel = 0;
          }
        }

        me.moving = isMoving;
        me.sprinting = wantsSprint;
        me.jumpOffset = jumpRef.current.height;
        me.renderWx = me.wx;
        me.renderWy = me.wy;

        if (now - lastEmitRef.current > 45) {
          emitMove({
            wx: me.wx,
            wy: me.wy,
            dir: me.dir,
            moving: me.moving,
            sprinting: me.sprinting,
            sitting: me.sitting,
            jumpOffset: me.jumpOffset,
          });
          lastEmitRef.current = now;
        }

        if (now - lastHudSyncRef.current > 180) {
          lastHudSyncRef.current = now;
          setHudStats((prev) => ({ ...prev, energy: Math.round(energyRef.current) }));
          setZoneName(getZoneName(me.wx, me.wy));
          setNearbyAction(getNearbyInteraction(schoolMap, me));
          const peers: OnlinePeerItem[] = Object.values(playersRef.current)
            .filter((pl) => pl.id !== selfId)
            .map((pl) => ({
              id: pl.id,
              name: pl.name,
              role: pl.role,
              zone: getZoneName(pl.wx, pl.wy),
            }));
          setOnlinePeers(peers);
        }
      }

      Object.values(playersRef.current).forEach((pl) => {
        if (pl.id !== selfId) {
          pl.renderWx += (pl.wx - pl.renderWx) * Math.min(1, 12 * dt);
          pl.renderWy += (pl.wy - pl.renderWy) * Math.min(1, 12 * dt);
        }
        pl.walkPhase = pl.moving
          ? (pl.walkPhase || 0) + (pl.sprinting ? 16 : 10) * dt
          : 0;
      });

      worldEffectsRef.current = worldEffectsRef.current.filter((ef) => {
        ef.progress += 1.5 * dt;
        return ef.progress < 1;
      });
    },
    [emitMove, gameState, schoolMap]
  );

  const handleJoin = (config: CharacterConfig) => {
    const clean = sanitizeCharacterConfig(config);
    setSavedCharacter(clean);
    setActiveCharacter(clean);
    writeCachedAppearance(authUser?.id, clean);
    joinGame(clean);
  };

  const handleOpenCustomizer = () => {
    const selfId = selfIdRef.current;
    const me = selfId ? playersRef.current[selfId] : null;
    const current = me
      ? sanitizeCharacterConfig({
          role: me.role,
          hairStyle: me.hairStyle,
          hairColor: me.hairColor,
          skinColor: me.skinColor,
          eyeStyle: me.eyeStyle,
          glasses: me.glasses,
          headAccessory: me.headAccessory,
          bagStyle: me.bagStyle,
          shoeStyle: me.shoeStyle,
          accentColor: me.accentColor,
        })
      : activeCharacter;
    setDraftCharacter(current);
    setCustomizerOpen(true);
  };

  const handleApplyInGameAppearance = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeCharacterConfig(draftCharacter);
    const selfId = selfIdRef.current;
    if (selfId && playersRef.current[selfId]) {
      Object.assign(playersRef.current[selfId], clean);
    }
    setPlayerRole(clean.role);
    setActiveCharacter(clean);
    setSavedCharacter(clean);
    writeCachedAppearance(authUser?.id, clean);
    updateAppearance(clean);
    setCustomizerOpen(false);
    soundFX.playInteract(true);
    triggerToast('Karakter 3D berhasil diperbarui!', 'ok');
  };

  const handleGroundClick = useCallback(
    (wx: number, wy: number) => {
      if (gameState !== 'PLAYING' || activeQuiz || studyOpen || customizerOpen || chessOpen) return;
      const clampedX = clampWorldCoord(wx);
      const clampedY = clampWorldCoord(wy);
      if (canMoveTo(schoolMap, clampedX, clampedY)) {
        moveTargetRef.current = {
          wx: clampedX,
          wy: clampedY,
          createdAt: performance.now(),
        };
      }
    },
    [activeQuiz, chessOpen, customizerOpen, gameState, schoolMap, studyOpen]
  );

  const adjustZoom = useCallback((delta: number) => {
    zoomRef.current = Math.max(0.65, Math.min(1.65, zoomRef.current + delta));
  }, []);

  const toggleMute = () => {
    soundFX.muted = !soundFX.muted;
    setMuted(soundFX.muted);
  };

  return (
    <div
      className="relative w-screen h-screen overflow-hidden bg-slate-950 touch-none select-none"
      style={{ height: '100dvh' } as React.CSSProperties}
    >
      <NusantaraViewport3D
        schoolMap={schoolMap}
        playersRef={playersRef}
        selfIdRef={selfIdRef}
        chatBubblesRef={chatBubblesRef}
        emotesRef={emotesRef}
        worldEffectsRef={worldEffectsRef}
        moveTargetRef={moveTargetRef}
        soccerBallRef={soccerBallRef}
        phaseRef={phaseRef}
        zoomRef={zoomRef}
        quarterTurnsRef={quarterTurnsRef}
        minimapRef={minimapRef}
        gameState={gameState}
        onGroundClick={handleGroundClick}
        onWheelZoom={adjustZoom}
        onSimulateStep={handleSimulateStep}
      />

      {gameState === 'TITLE_MENU' && (
        <>
          <LoginScreen
            accountName={authUser?.name ?? 'Siswa'}
            initialConfig={savedCharacter}
            onJoin={handleJoin}
            connecting={connecting}
            errorMsg={connError}
          />
          {(onExitToLobby || onExitToDashboard) && (
            <div className="fixed top-3.5 left-3.5 right-3.5 z-50 flex items-center justify-between gap-2 pointer-events-none">
              {onExitToLobby ? (
                <button
                  type="button"
                  onClick={onExitToLobby}
                  className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-700/80 bg-slate-900/94 text-slate-200 hover:text-white hover:bg-slate-800 transition-colors min-h-[38px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Lobby</span>
                </button>
              ) : (
                <span />
              )}
              {onExitToDashboard && (
                <button
                  type="button"
                  onClick={onExitToDashboard}
                  className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-700/80 bg-slate-900/94 text-slate-200 hover:text-white hover:bg-slate-800 transition-colors min-h-[38px]"
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  <span>Mode Biasa</span>
                </button>
              )}
            </div>
          )}
        </>
      )}

      {gameState === 'PLAYING' && (
        <div className="pointer-events-none fixed inset-0 z-20">
          <GameHud
            selfId={selfIdRef.current}
            playerName={playerName}
            playerRole={playerRole}
            onlineCount={onlineCount}
            hudStats={hudStats}
            phase={phase}
            phaseTimer={phaseTimer}
            zoneName={zoneName}
            lobbyLabel={lobbyLabel}
            toasts={toasts}
            onDismissToast={dismissToast}
            isTouch={isTouch}
            muted={muted}
            showControls={showControls}
            nearbyAction={nearbyAction}
            minimapRef={minimapRef}
            soccerState={soccerState}
            challengeInvite={chessInvite}
            onAcceptChallenge={(invite) => {
              setChessTableId(invite.tableId);
              setChessOpen(true);
              joinChessTable(invite.tableId);
              setChessInvite(null);
            }}
            onDismissChallenge={() => setChessInvite(null)}
            onJoinSoccerTeam={joinSoccerTeam}
            onKickSoccer={handleKickSoccer}
            onResetSoccer={resetSoccerBall}
            onOpenChess={() => {
              setChessTableId(1);
              setChessOpen(true);
            }}
            onAdjustZoom={adjustZoom}
            onRotateCamera={rotateCamera}
            onToggleMute={toggleMute}
            onToggleControls={() => setShowControls((v) => !v)}
            onCloseControls={() => setShowControls(false)}
            onOpenStudy={() => setStudyOpen(true)}
            onOpenCustomizer={handleOpenCustomizer}
            onInteract={performInteraction}
            onExitToLobby={onExitToLobby}
            onExitToDashboard={onExitToDashboard}
          />

          {isTouch && !chatOpen && !studyOpen && !activeQuiz && !customizerOpen && !chessOpen && (
            <Gamepad
              onDirection={applyVirtualDirection}
              onInteract={performInteraction}
              onJump={virtualJump}
              onSprint={virtualSprint}
            />
          )}

          <GameChatPanel
            chatLog={chatLog}
            chatOpen={chatOpen}
            unreadCount={unreadChat}
            isTouch={isTouch}
            onlinePeers={onlinePeers}
            chatInputRef={chatInputRef}
            onToggleOpen={handleToggleChat}
            onSendChat={sendChat}
            onSendEmote={sendEmote}
            onChallengeChess={(targetId) => {
              setChessTableId(1);
              setChessOpen(true);
              joinChessTable(1);
              challengeChess(targetId, 1);
            }}
          />
        </div>
      )}

      {customizerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden my-auto">
            <div className="p-5 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-800">
                <div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-50">
                    Personalisasi Karakter 3D
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Atur gaya rambut, hijab, ekspresi, kacamata, tas, sepatu, dan aksesori secara langsung.
                  </p>
                </div>
                <div className="flex items-start gap-2 self-center sm:self-start">
                  <CharacterPreview name={playerName} config={draftCharacter} />
                  <button
                    type="button"
                    onClick={() => setCustomizerOpen(false)}
                    aria-label="Tutup pengaturan karakter"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <form onSubmit={handleApplyInGameAppearance} className="mt-4 space-y-4">
                <CharacterCustomizerFields value={draftCharacter} onChange={setDraftCharacter} />
                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCustomizerOpen(false)}
                    className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 text-sm font-medium transition-colors cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 min-h-[40px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    Terapkan Karakter
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {activeQuiz && (
        <QuizModal
          question={activeQuiz}
          onAnswer={(selectedIndex) => sendQuizAnswer(activeQuiz.id, selectedIndex)}
          onClose={() => setActiveQuiz(null)}
        />
      )}

      <ChessDuelModal
        open={chessOpen}
        initialTableId={chessTableId}
        selfId={selfIdRef.current}
        tables={chessTables}
        onlinePeers={onlinePeers}
        onClose={() => setChessOpen(false)}
        onJoinTable={joinChessTable}
        onStartBot={startChessBot}
        onMove={sendChessMove}
        onResign={resignChess}
        onRematch={rematchChess}
        onLeaveTable={leaveChessTable}
        onChallengePeer={challengeChess}
      />

      <LearningHub open={studyOpen} onClose={() => setStudyOpen(false)} />
    </div>
  );
}
