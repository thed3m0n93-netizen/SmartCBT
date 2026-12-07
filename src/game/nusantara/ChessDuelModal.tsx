import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Crown,
  Flag,
  LogOut,
  RotateCcw,
  Swords,
  Users,
  X,
} from 'lucide-react';
import {
  getLegalMovesForSquare,
  type ChessColor,
  type ChessMoveCandidate,
  type ChessPiece,
  type ChessPieceType,
  type ChessSquare,
} from './chessEngine';
import type { ChessTableSnapshot } from './types';

interface OnlinePeerInfo {
  id: string;
  name: string;
  zone: string;
}

interface ChessDuelModalProps {
  open: boolean;
  initialTableId: number;
  selfId: string | null;
  tables: ChessTableSnapshot[];
  onlinePeers: OnlinePeerInfo[];
  onClose: () => void;
  onJoinTable: (tableId: number, preferredColor?: 'w' | 'b') => void;
  onStartBot: (tableId: number, difficulty?: 'easy' | 'medium') => void;
  onMove: (tableId: number, from: ChessSquare, to: ChessSquare, promotion?: ChessPieceType) => void;
  onResign: (tableId: number) => void;
  onRematch: (tableId: number) => void;
  onLeaveTable: (tableId: number) => void;
  onChallengePeer: (targetId: string, tableId: number) => void;
}

const PIECE_GLYPHS: Record<ChessColor, Record<ChessPieceType, string>> = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export const ChessDuelModal: React.FC<ChessDuelModalProps> = ({
  open,
  initialTableId,
  selfId,
  tables,
  onlinePeers,
  onClose,
  onJoinTable,
  onStartBot,
  onMove,
  onResign,
  onRematch,
  onLeaveTable,
  onChallengePeer,
}) => {
  const [selectedTableId, setSelectedTableId] = useState(initialTableId || 1);
  const [selectedSquare, setSelectedSquare] = useState<ChessSquare | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{
    from: ChessSquare;
    to: ChessSquare;
  } | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);

  useEffect(() => {
    if (open && initialTableId) {
      setSelectedTableId(initialTableId);
      setSelectedSquare(null);
      setPendingPromo(null);
    }
  }, [initialTableId, open]);

  const table = useMemo(
    () => tables.find((t) => t.tableId === selectedTableId) ?? tables[0] ?? null,
    [selectedTableId, tables]
  );

  const myColor: ChessColor | null = useMemo(() => {
    if (!table || !selfId) return null;
    if (table.white?.socketId === selfId) return 'w';
    if (table.black?.socketId === selfId && !table.black.isBot) return 'b';
    return null;
  }, [selfId, table]);

  const legalMoves = useMemo<ChessMoveCandidate[]>(() => {
    if (!table || !selectedSquare || !myColor) return [];
    if (table.result.status !== 'playing') return [];
    if (table.boardState.turn !== myColor) return [];
    return getLegalMovesForSquare(table.boardState, selectedSquare.r, selectedSquare.c);
  }, [myColor, selectedSquare, table]);

  // Clear selection whenever turn or table changes
  useEffect(() => {
    setSelectedSquare(null);
    setPendingPromo(null);
  }, [table?.boardState.turn, table?.tableId]);

  if (!open || !table) return null;

  const isPlaying = table.result.status === 'playing';
  const isFinished = table.result.status === 'finished';
  const isMyTurn = Boolean(myColor && isPlaying && table.boardState.turn === myColor);
  const flipped = myColor === 'b';

  const ranksOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const filesOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const handleSquareClick = (r: number, c: number) => {
    if (!isMyTurn || !myColor) return;

    const targetCandidate = legalMoves.find((m) => m.r === r && m.c === c);
    if (selectedSquare && targetCandidate) {
      if (targetCandidate.isPromotion) {
        setPendingPromo({ from: selectedSquare, to: { r, c } });
        return;
      }
      onMove(table.tableId, selectedSquare, { r, c });
      setSelectedSquare(null);
      return;
    }

    const piece: ChessPiece | null = table.boardState.board[r][c];
    if (piece && piece.color === myColor) {
      if (selectedSquare && selectedSquare.r === r && selectedSquare.c === c) {
        setSelectedSquare(null);
      } else {
        setSelectedSquare({ r, c });
      }
    } else {
      setSelectedSquare(null);
    }
  };

  const statusText = (() => {
    if (isFinished) {
      if (table.result.winnerColor === 'draw') {
        return `Permainan Berakhir Seri — ${table.result.reason ?? ''}`;
      }
      return `Pemenang: ${table.result.winnerName ?? 'Pemain'} (${table.result.reason ?? 'Menang'})`;
    }
    if (!table.white || !table.black) {
      return 'Menunggu pemain duduk di kedua sisi papan...';
    }
    const turnName = table.boardState.turn === 'w' ? table.white.name : table.black.name;
    const checkTag = table.boardState.inCheck ? ' · SKAK!' : '';
    return `Giliran ${table.boardState.turn === 'w' ? 'Putih' : 'Hitam'}: ${turnName}${checkTag}`;
  })();

  const topSeat = flipped ? table.white : table.black;
  const bottomSeat = flipped ? table.black : table.white;
  const topCaptured = flipped ? table.boardState.capturedByWhite : table.boardState.capturedByBlack;
  const bottomCaptured = flipped ? table.boardState.capturedByBlack : table.boardState.capturedByWhite;
  const topCaptureColor: ChessColor = flipped ? 'b' : 'w';
  const bottomCaptureColor: ChessColor = flipped ? 'w' : 'b';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/82 p-3 sm:p-4 overflow-y-auto pointer-events-auto">
      <div className="w-full max-w-4xl bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl overflow-hidden my-auto">
        {/* Header & Table Switcher */}
        <div className="px-4 py-3 sm:px-5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-300 text-lg">
              ♟️
            </div>
            <div>
              <h2 className="font-display font-bold text-base sm:text-lg text-slate-50 leading-tight">
                Arena Duel Catur Kampus
              </h2>
              <p className="text-xs text-slate-400">
                Tantang teman sekelas atau berlatih melawan Bot Nusantara
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {tables.map((t) => {
              const active = t.tableId === table.tableId;
              const occupied = (t.white ? 1 : 0) + (t.black ? 1 : 0);
              return (
                <button
                  key={t.tableId}
                  type="button"
                  onClick={() => setSelectedTableId(t.tableId)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  Meja {t.tableId}{' '}
                  <span className="opacity-75">
                    ({t.result.status === 'playing' ? 'Live' : `${occupied}/2`})
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup papan catur"
              className="ml-1 p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-[minmax(0,420px)_1fr] gap-5 items-start">
          {/* Left: Interactive 8x8 Board */}
          <div className="flex flex-col items-center w-full">
            {/* Top Opponent Strip */}
            <div className="w-full max-w-[400px] flex items-center justify-between gap-2 px-3 py-2 mb-2 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-3 h-3 rounded-full shrink-0 border ${
                    flipped ? 'bg-slate-100 border-slate-300' : 'bg-slate-800 border-slate-500'
                  }`}
                />
                <span className="text-xs font-bold text-slate-100 truncate">
                  {topSeat ? topSeat.name : 'Kursi Kosong'}
                </span>
                {topSeat?.isBot && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 font-semibold">
                    AI
                  </span>
                )}
              </div>
              <div className="flex items-center gap-0.5 text-sm leading-none text-slate-300">
                {topCaptured.slice(-8).map((pt, i) => (
                  <span key={`${pt}-${i}`}>{PIECE_GLYPHS[topCaptureColor][pt]}</span>
                ))}
              </div>
            </div>

            {/* Checkerboard */}
            <div className="relative w-full max-w-[400px] aspect-square rounded-xl overflow-hidden border-4 border-amber-900/90 shadow-xl select-none">
              <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
                {ranksOrder.map((r) =>
                  filesOrder.map((c) => {
                    const isLight = (r + c) % 2 === 0;
                    const piece = table.boardState.board[r][c];
                    const isSelected = selectedSquare?.r === r && selectedSquare?.c === c;
                    const moveCand = legalMoves.find((m) => m.r === r && m.c === c);
                    const isLastMove =
                      (table.boardState.lastMove?.from.r === r &&
                        table.boardState.lastMove?.from.c === c) ||
                      (table.boardState.lastMove?.to.r === r &&
                        table.boardState.lastMove?.to.c === c);
                    const isCheckKing =
                      piece?.type === 'k' && piece.color === table.boardState.inCheck;

                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        onClick={() => handleSquareClick(r, c)}
                        className={`relative flex items-center justify-center transition-colors ${
                          isMyTurn ? 'cursor-pointer' : 'cursor-default'
                        }`}
                        style={{
                          backgroundColor: isCheckKing
                            ? '#ef4444'
                            : isSelected
                            ? '#eab308'
                            : isLastMove
                            ? isLight
                              ? '#fde68a'
                              : '#ca8a04'
                            : isLight
                            ? '#f4e4c1'
                            : '#9c6633',
                        }}
                        aria-label={`${FILES[c]}${8 - r}`}
                      >
                        {piece && (
                          <span
                            className={`text-[28px] sm:text-[34px] leading-none drop-shadow-sm ${
                              piece.color === 'w'
                                ? 'text-white [text-shadow:0_1px_3px_rgba(15,23,42,0.85)]'
                                : 'text-slate-900 [text-shadow:0_1px_1px_rgba(255,255,255,0.45)]'
                            }`}
                          >
                            {PIECE_GLYPHS[piece.color][piece.type]}
                          </span>
                        )}

                        {moveCand && !moveCand.isCapture && (
                          <span className="w-3 h-3 rounded-full bg-slate-900/35 pointer-events-none" />
                        )}
                        {moveCand && moveCand.isCapture && (
                          <span className="absolute inset-1 rounded-full border-[3px] border-rose-600/75 pointer-events-none" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              {/* Pawn Promotion Picker */}
              {pendingPromo && myColor && (
                <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-3 z-20">
                  <div className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                    Pilih Promosi Bidak
                  </div>
                  <div className="flex items-center gap-2">
                    {(['q', 'r', 'b', 'n'] as ChessPieceType[]).map((pt) => (
                      <button
                        key={pt}
                        type="button"
                        onClick={() => {
                          onMove(table.tableId, pendingPromo.from, pendingPromo.to, pt);
                          setPendingPromo(null);
                          setSelectedSquare(null);
                        }}
                        className="w-14 h-14 rounded-xl bg-slate-800 hover:bg-amber-500/30 border border-amber-400/60 text-3xl text-white flex items-center justify-center cursor-pointer"
                      >
                        {PIECE_GLYPHS[myColor][pt]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Self / White Strip */}
            <div className="w-full max-w-[400px] flex items-center justify-between gap-2 px-3 py-2 mt-2 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-3 h-3 rounded-full shrink-0 border ${
                    flipped ? 'bg-slate-800 border-slate-500' : 'bg-slate-100 border-slate-300'
                  }`}
                />
                <span className="text-xs font-bold text-slate-100 truncate">
                  {bottomSeat ? bottomSeat.name : 'Kursi Kosong'}
                </span>
                {myColor && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-semibold">
                    Anda
                  </span>
                )}
              </div>
              <div className="flex items-center gap-0.5 text-sm leading-none text-slate-300">
                {bottomCaptured.slice(-8).map((pt, i) => (
                  <span key={`${pt}-${i}`}>{PIECE_GLYPHS[bottomCaptureColor][pt]}</span>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Controls, Actions, Invite & Move History */}
          <div className="flex flex-col gap-3.5">
            <div
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                isFinished
                  ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
                  : table.boardState.inCheck
                  ? 'bg-rose-950/70 border-rose-500/60 text-rose-200'
                  : isMyTurn
                  ? 'bg-sky-950/70 border-sky-500/60 text-sky-200'
                  : 'bg-slate-800/70 border-slate-700 text-slate-200'
              }`}
            >
              <Crown className="w-4 h-4 shrink-0 text-amber-400" />
              <span>{statusText}</span>
            </div>

            {/* Seat & Match Actions */}
            <div className="grid grid-cols-2 gap-2">
              {!myColor && !table.white && (
                <button
                  type="button"
                  onClick={() => onJoinTable(table.tableId, 'w')}
                  className="px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-white text-slate-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Swords className="w-3.5 h-3.5" />
                  <span>Gabung Putih</span>
                </button>
              )}
              {!myColor && (!table.black || table.black.isBot) && (
                <button
                  type="button"
                  onClick={() => onJoinTable(table.tableId, 'b')}
                  className="px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Swords className="w-3.5 h-3.5" />
                  <span>Gabung Hitam</span>
                </button>
              )}
              {(!table.white || table.white.socketId === selfId) &&
                (!table.black || table.black.isBot) && (
                  <button
                    type="button"
                    onClick={() => onStartBot(table.tableId, 'medium')}
                    className="col-span-2 px-3 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Bot className="w-4 h-4" />
                    <span>Main Lawan Bot Nusantara (Latihan)</span>
                  </button>
                )}

              {myColor && isPlaying && (
                <button
                  type="button"
                  onClick={() => onResign(table.tableId)}
                  className="px-3 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>Menyerah</span>
                </button>
              )}

              {myColor && isFinished && (
                <button
                  type="button"
                  onClick={() => onRematch(table.tableId)}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Main Lagi</span>
                </button>
              )}

              {myColor && (
                <button
                  type="button"
                  onClick={() => onLeaveTable(table.tableId)}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Berdiri dari Meja</span>
                </button>
              )}
            </div>

            {/* Invite Online Classmate */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/55 p-3">
              <button
                type="button"
                onClick={() => setInviteOpen((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-semibold text-sky-300 hover:text-sky-200 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  Ajak Siswa Online Duel ({onlinePeers.length})
                </span>
                <span>{inviteOpen ? '▲' : '▼'}</span>
              </button>

              {inviteOpen && (
                <div className="mt-2.5 max-h-32 overflow-y-auto space-y-1.5 pr-1">
                  {onlinePeers.length === 0 ? (
                    <div className="text-[11px] text-slate-400">
                      Belum ada siswa lain di lobi saat ini.
                    </div>
                  ) : (
                    onlinePeers.map((peer) => (
                      <div
                        key={peer.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 truncate">{peer.name}</div>
                          <div className="text-[10px] text-slate-400 truncate">{peer.zone}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onChallengePeer(peer.id, table.tableId)}
                          className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                        >
                          Ajak
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Move History */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/55 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Riwayat Langkah ({table.boardState.history.length})
              </div>
              <div className="h-36 overflow-y-auto grid grid-cols-2 gap-x-3 gap-y-1 text-xs font-mono pr-1">
                {table.boardState.history.length === 0 ? (
                  <div className="col-span-2 text-slate-500 italic font-sans">
                    Belum ada langkah dimulai.
                  </div>
                ) : (
                  Array.from({ length: Math.ceil(table.boardState.history.length / 2) }).map(
                    (_, pairIdx) => {
                      const wMove = table.boardState.history[pairIdx * 2];
                      const bMove = table.boardState.history[pairIdx * 2 + 1];
                      return (
                        <React.Fragment key={pairIdx}>
                          <div className="text-slate-200">
                            <span className="text-slate-500 mr-1.5">{pairIdx + 1}.</span>
                            {wMove?.san}
                          </div>
                          <div className="text-amber-200/90">{bMove?.san ?? ''}</div>
                        </React.Fragment>
                      );
                    }
                  )
                )}
              </div>
            </div>

            <div className="text-[11px] text-slate-400 leading-relaxed">
              Hadiah duel: <strong className="text-emerald-300">+60 XP &amp; Rp 2.500</strong> (PvP) ·{' '}
              <strong className="text-violet-300">+40 XP &amp; Rp 1.500</strong> (vs Bot AI).
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ChessDuelModal;
