export type ChessColor = 'w' | 'b';
export type ChessPieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export interface ChessPiece {
  color: ChessColor;
  type: ChessPieceType;
}

export interface ChessSquare {
  r: number; // 0 = rank 8 (top), 7 = rank 1 (bottom)
  c: number; // 0 = file a (left), 7 = file h (right)
}

export interface CastlingRights {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}

export interface ChessMoveCandidate {
  r: number;
  c: number;
  isCapture: boolean;
  isCastle?: 'K' | 'Q';
  isEnPassant?: boolean;
  isPromotion?: boolean;
}

export interface ChessMoveRecord {
  from: ChessSquare;
  to: ChessSquare;
  piece: ChessPieceType;
  color: ChessColor;
  captured?: ChessPieceType;
  promotion?: ChessPieceType;
  castle?: 'K' | 'Q';
  enPassant?: boolean;
  san: string;
}

export type ChessStatus =
  | 'playing'
  | 'check'
  | 'checkmate'
  | 'stalemate'
  | 'draw_insufficient';

export interface ChessBoardState {
  board: (ChessPiece | null)[][];
  turn: ChessColor;
  castling: CastlingRights;
  enPassant: ChessSquare | null;
  halfmoveClock: number;
  fullmoveNumber: number;
  status: ChessStatus;
  winner: ChessColor | null;
  inCheck: ChessColor | null;
  capturedByWhite: ChessPieceType[];
  capturedByBlack: ChessPieceType[];
  history: ChessMoveRecord[];
  lastMove: { from: ChessSquare; to: ChessSquare } | null;
}

const FILES = 'abcdefgh';
const PIECE_VALUES: Record<ChessPieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

function opposite(color: ChessColor): ChessColor {
  return color === 'w' ? 'b' : 'w';
}

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

export function squareName(sq: ChessSquare): string {
  return `${FILES[sq.c] ?? 'a'}${8 - sq.r}`;
}

export function createInitialChessState(): ChessBoardState {
  const backRank: ChessPieceType[] = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  const board: (ChessPiece | null)[][] = Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => null)
  );

  for (let c = 0; c < 8; c++) {
    board[0][c] = { color: 'b', type: backRank[c] };
    board[1][c] = { color: 'b', type: 'p' };
    board[6][c] = { color: 'w', type: 'p' };
    board[7][c] = { color: 'w', type: backRank[c] };
  }

  return {
    board,
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null,
    halfmoveClock: 0,
    fullmoveNumber: 1,
    status: 'playing',
    winner: null,
    inCheck: null,
    capturedByWhite: [],
    capturedByBlack: [],
    history: [],
    lastMove: null,
  };
}

export function cloneChessState(state: ChessBoardState): ChessBoardState {
  return {
    board: state.board.map((row) => row.map((cell) => (cell ? { ...cell } : null))),
    turn: state.turn,
    castling: { ...state.castling },
    enPassant: state.enPassant ? { ...state.enPassant } : null,
    halfmoveClock: state.halfmoveClock,
    fullmoveNumber: state.fullmoveNumber,
    status: state.status,
    winner: state.winner,
    inCheck: state.inCheck,
    capturedByWhite: [...state.capturedByWhite],
    capturedByBlack: [...state.capturedByBlack],
    history: state.history.map((m) => ({ ...m, from: { ...m.from }, to: { ...m.to } })),
    lastMove: state.lastMove
      ? { from: { ...state.lastMove.from }, to: { ...state.lastMove.to } }
      : null,
  };
}

export function findKing(board: (ChessPiece | null)[][], color: ChessColor): ChessSquare | null {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'k') {
        return { r, c };
      }
    }
  }
  return null;
}

export function isSquareAttacked(
  board: (ChessPiece | null)[][],
  targetR: number,
  targetC: number,
  byColor: ChessColor
): boolean {
  // Pawn attacks
  const pawnDir = byColor === 'w' ? 1 : -1; // square where attacking pawn sits relative to target
  for (const dc of [-1, 1]) {
    const pr = targetR + pawnDir;
    const pc = targetC + dc;
    if (inBounds(pr, pc)) {
      const p = board[pr][pc];
      if (p && p.color === byColor && p.type === 'p') return true;
    }
  }

  // Knight attacks
  const knightSteps = [
    [-2, -1],
    [-2, 1],
    [-1, -2],
    [-1, 2],
    [1, -2],
    [1, 2],
    [2, -1],
    [2, 1],
  ];
  for (const [dr, dc] of knightSteps) {
    const nr = targetR + dr;
    const nc = targetC + dc;
    if (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p && p.color === byColor && p.type === 'n') return true;
    }
  }

  // King adjacency
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const kr = targetR + dr;
      const kc = targetC + dc;
      if (inBounds(kr, kc)) {
        const p = board[kr][kc];
        if (p && p.color === byColor && p.type === 'k') return true;
      }
    }
  }

  // Orthogonal rays (Rook / Queen)
  const orthoDirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (const [dr, dc] of orthoDirs) {
    let r = targetR + dr;
    let c = targetC + dc;
    while (inBounds(r, c)) {
      const p = board[r][c];
      if (p) {
        if (p.color === byColor && (p.type === 'r' || p.type === 'q')) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  // Diagonal rays (Bishop / Queen)
  const diagDirs = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  for (const [dr, dc] of diagDirs) {
    let r = targetR + dr;
    let c = targetC + dc;
    while (inBounds(r, c)) {
      const p = board[r][c];
      if (p) {
        if (p.color === byColor && (p.type === 'b' || p.type === 'q')) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return false;
}

function getPseudoMovesForSquare(
  state: ChessBoardState,
  r: number,
  c: number
): ChessMoveCandidate[] {
  const piece = state.board[r]?.[c];
  if (!piece || piece.color !== state.turn) return [];

  const color = piece.color;
  const enemy = opposite(color);
  const moves: ChessMoveCandidate[] = [];

  if (piece.type === 'p') {
    const dir = color === 'w' ? -1 : 1;
    const startRank = color === 'w' ? 6 : 1;
    const promoRank = color === 'w' ? 0 : 7;

    const r1 = r + dir;
    if (inBounds(r1, c) && !state.board[r1][c]) {
      moves.push({
        r: r1,
        c,
        isCapture: false,
        isPromotion: r1 === promoRank,
      });
      const r2 = r + dir * 2;
      if (r === startRank && inBounds(r2, c) && !state.board[r2][c]) {
        moves.push({ r: r2, c, isCapture: false });
      }
    }

    for (const dc of [-1, 1]) {
      const nc = c + dc;
      if (!inBounds(r1, nc)) continue;
      const target = state.board[r1][nc];
      if (target && target.color === enemy) {
        moves.push({
          r: r1,
          c: nc,
          isCapture: true,
          isPromotion: r1 === promoRank,
        });
      } else if (state.enPassant && state.enPassant.r === r1 && state.enPassant.c === nc) {
        moves.push({
          r: r1,
          c: nc,
          isCapture: true,
          isEnPassant: true,
        });
      }
    }
    return moves;
  }

  if (piece.type === 'n') {
    const steps = [
      [-2, -1],
      [-2, 1],
      [-1, -2],
      [-1, 2],
      [1, -2],
      [1, 2],
      [2, -1],
      [2, 1],
    ];
    for (const [dr, dc] of steps) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const target = state.board[nr][nc];
      if (!target || target.color === enemy) {
        moves.push({ r: nr, c: nc, isCapture: Boolean(target) });
      }
    }
    return moves;
  }

  if (piece.type === 'b' || piece.type === 'r' || piece.type === 'q') {
    const dirs: [number, number][] = [];
    if (piece.type === 'b' || piece.type === 'q') {
      dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
    }
    if (piece.type === 'r' || piece.type === 'q') {
      dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
    }
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        const target = state.board[nr][nc];
        if (!target) {
          moves.push({ r: nr, c: nc, isCapture: false });
        } else {
          if (target.color === enemy) {
            moves.push({ r: nr, c: nc, isCapture: true });
          }
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return moves;
  }

  if (piece.type === 'k') {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const target = state.board[nr][nc];
        if (!target || target.color === enemy) {
          moves.push({ r: nr, c: nc, isCapture: Boolean(target) });
        }
      }
    }

    // Castling
    const homeRank = color === 'w' ? 7 : 0;
    if (r === homeRank && c === 4 && !isSquareAttacked(state.board, homeRank, 4, enemy)) {
      const canK = color === 'w' ? state.castling.wK : state.castling.bK;
      const canQ = color === 'w' ? state.castling.wQ : state.castling.bQ;

      if (
        canK &&
        !state.board[homeRank][5] &&
        !state.board[homeRank][6] &&
        state.board[homeRank][7]?.type === 'r' &&
        state.board[homeRank][7]?.color === color &&
        !isSquareAttacked(state.board, homeRank, 5, enemy) &&
        !isSquareAttacked(state.board, homeRank, 6, enemy)
      ) {
        moves.push({ r: homeRank, c: 6, isCapture: false, isCastle: 'K' });
      }

      if (
        canQ &&
        !state.board[homeRank][3] &&
        !state.board[homeRank][2] &&
        !state.board[homeRank][1] &&
        state.board[homeRank][0]?.type === 'r' &&
        state.board[homeRank][0]?.color === color &&
        !isSquareAttacked(state.board, homeRank, 3, enemy) &&
        !isSquareAttacked(state.board, homeRank, 2, enemy)
      ) {
        moves.push({ r: homeRank, c: 2, isCapture: false, isCastle: 'Q' });
      }
    }
  }

  return moves;
}

function executeOnBoard(
  board: (ChessPiece | null)[][],
  from: ChessSquare,
  candidate: ChessMoveCandidate,
  promotion?: ChessPieceType
): (ChessPiece | null)[][] {
  const next = board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
  const movingPiece = next[from.r][from.c];
  if (!movingPiece) return next;

  next[from.r][from.c] = null;

  if (candidate.isEnPassant) {
    next[from.r][candidate.c] = null;
  }

  if (candidate.isCastle === 'K') {
    const rook = next[from.r][7];
    next[from.r][7] = null;
    next[from.r][5] = rook;
  } else if (candidate.isCastle === 'Q') {
    const rook = next[from.r][0];
    next[from.r][0] = null;
    next[from.r][3] = rook;
  }

  const promoPiece: ChessPieceType =
    candidate.isPromotion && promotion && ['q', 'r', 'b', 'n'].includes(promotion)
      ? promotion
      : candidate.isPromotion
      ? 'q'
      : movingPiece.type;

  next[candidate.r][candidate.c] = { color: movingPiece.color, type: promoPiece };
  return next;
}

export function getLegalMovesForSquare(
  state: ChessBoardState,
  r: number,
  c: number
): ChessMoveCandidate[] {
  if (state.status === 'checkmate' || state.status === 'stalemate' || state.status === 'draw_insufficient') {
    return [];
  }
  const piece = state.board[r]?.[c];
  if (!piece || piece.color !== state.turn) return [];

  const pseudo = getPseudoMovesForSquare(state, r, c);
  const enemy = opposite(piece.color);

  return pseudo.filter((cand) => {
    const simulated = executeOnBoard(state.board, { r, c }, cand);
    const kingSq = findKing(simulated, piece.color);
    if (!kingSq) return false;
    return !isSquareAttacked(simulated, kingSq.r, kingSq.c, enemy);
  });
}

export function getAllLegalMoves(
  state: ChessBoardState
): { from: ChessSquare; to: ChessSquare; candidate: ChessMoveCandidate }[] {
  const list: { from: ChessSquare; to: ChessSquare; candidate: ChessMoveCandidate }[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = state.board[r][c];
      if (!piece || piece.color !== state.turn) continue;
      const cands = getLegalMovesForSquare(state, r, c);
      for (const cand of cands) {
        list.push({ from: { r, c }, to: { r: cand.r, c: cand.c }, candidate: cand });
      }
    }
  }
  return list;
}

function hasInsufficientMaterial(board: (ChessPiece | null)[][]): boolean {
  const minors: { color: ChessColor; type: ChessPieceType; squareDark: boolean }[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.type === 'k') continue;
      if (p.type === 'p' || p.type === 'r' || p.type === 'q') return false;
      minors.push({ color: p.color, type: p.type, squareDark: (r + c) % 2 === 1 });
    }
  }
  if (minors.length <= 1) return true;
  if (
    minors.length === 2 &&
    minors[0].type === 'b' &&
    minors[1].type === 'b' &&
    minors[0].squareDark === minors[1].squareDark
  ) {
    return true;
  }
  return false;
}

export function applyChessMove(
  state: ChessBoardState,
  from: ChessSquare,
  to: ChessSquare,
  promotion?: ChessPieceType
): { ok: true; state: ChessBoardState; move: ChessMoveRecord } | { ok: false; error: string } {
  if (!inBounds(from.r, from.c) || !inBounds(to.r, to.c)) {
    return { ok: false, error: 'Koordinat papan tidak valid.' };
  }
  const piece = state.board[from.r][from.c];
  if (!piece) return { ok: false, error: 'Tidak ada bidak pada kotak awal.' };
  if (piece.color !== state.turn) return { ok: false, error: 'Bukan giliran Anda.' };

  const legal = getLegalMovesForSquare(state, from.r, from.c);
  const cand = legal.find((m) => m.r === to.r && m.c === to.c);
  if (!cand) {
    return { ok: false, error: 'Langkah tidak sesuai aturan catur.' };
  }

  const next = cloneChessState(state);
  const capturedPiece = cand.isEnPassant
    ? next.board[from.r][to.c]
    : next.board[to.r][to.c];

  next.board = executeOnBoard(next.board, from, cand, promotion);

  // Update castling rights
  if (piece.type === 'k') {
    if (piece.color === 'w') {
      next.castling.wK = false;
      next.castling.wQ = false;
    } else {
      next.castling.bK = false;
      next.castling.bQ = false;
    }
  }
  if (piece.type === 'r') {
    if (from.r === 7 && from.c === 0) next.castling.wQ = false;
    if (from.r === 7 && from.c === 7) next.castling.wK = false;
    if (from.r === 0 && from.c === 0) next.castling.bQ = false;
    if (from.r === 0 && from.c === 7) next.castling.bK = false;
  }
  if (to.r === 7 && to.c === 0) next.castling.wQ = false;
  if (to.r === 7 && to.c === 7) next.castling.wK = false;
  if (to.r === 0 && to.c === 0) next.castling.bQ = false;
  if (to.r === 0 && to.c === 7) next.castling.bK = false;

  // En passant target
  if (piece.type === 'p' && Math.abs(to.r - from.r) === 2) {
    next.enPassant = { r: (from.r + to.r) / 2, c: from.c };
  } else {
    next.enPassant = null;
  }

  if (capturedPiece) {
    if (piece.color === 'w') next.capturedByWhite.push(capturedPiece.type);
    else next.capturedByBlack.push(capturedPiece.type);
  }

  next.halfmoveClock = piece.type === 'p' || capturedPiece ? 0 : state.halfmoveClock + 1;
  if (piece.color === 'b') next.fullmoveNumber += 1;
  next.turn = opposite(piece.color);
  next.lastMove = { from: { ...from }, to: { ...to } };

  const opponentKing = findKing(next.board, next.turn);
  const inCheck = opponentKing
    ? isSquareAttacked(next.board, opponentKing.r, opponentKing.c, piece.color)
    : false;
  next.inCheck = inCheck ? next.turn : null;

  const oppMoves = getAllLegalMoves(next);
  if (oppMoves.length === 0) {
    if (inCheck) {
      next.status = 'checkmate';
      next.winner = piece.color;
    } else {
      next.status = 'stalemate';
      next.winner = null;
    }
  } else if (hasInsufficientMaterial(next.board)) {
    next.status = 'draw_insufficient';
    next.winner = null;
  } else {
    next.status = inCheck ? 'check' : 'playing';
    next.winner = null;
  }

  const promoApplied = cand.isPromotion
    ? promotion && ['q', 'r', 'b', 'n'].includes(promotion)
      ? promotion
      : 'q'
    : undefined;

  let san = '';
  if (cand.isCastle === 'K') {
    san = 'O-O';
  } else if (cand.isCastle === 'Q') {
    san = 'O-O-O';
  } else {
    const letter = piece.type === 'p' ? '' : piece.type.toUpperCase();
    const capPart = capturedPiece ? (piece.type === 'p' ? `${FILES[from.c]}x` : 'x') : '';
    const promoPart = promoApplied ? `=${promoApplied.toUpperCase()}` : '';
    san = `${letter}${capPart}${squareName(to)}${promoPart}`;
  }
  if (next.status === 'checkmate') san += '#';
  else if (inCheck) san += '+';

  const record: ChessMoveRecord = {
    from: { ...from },
    to: { ...to },
    piece: piece.type,
    color: piece.color,
    captured: capturedPiece?.type,
    promotion: promoApplied,
    castle: cand.isCastle,
    enPassant: cand.isEnPassant,
    san,
  };
  next.history.push(record);

  return { ok: true, state: next, move: record };
}

function evaluateBoard(board: (ChessPiece | null)[][], perspective: ChessColor): number {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const val = PIECE_VALUES[p.type];
      // Slight center-control bonus for pawns/knights/bishops
      const centerDist = Math.abs(3.5 - r) + Math.abs(3.5 - c);
      const posBonus = p.type === 'k' ? 0 : (7 - centerDist) * 4;
      const total = val + posBonus;
      score += p.color === perspective ? total : -total;
    }
  }
  return score;
}

export function pickBotChessMove(
  state: ChessBoardState,
  difficulty: 'easy' | 'medium' = 'medium'
): { from: ChessSquare; to: ChessSquare; promotion?: ChessPieceType } | null {
  const all = getAllLegalMoves(state);
  if (all.length === 0) return null;
  if (difficulty === 'easy') {
    const captures = all.filter((m) => m.candidate.isCapture);
    const pool = captures.length > 0 && Math.random() < 0.7 ? captures : all;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    return {
      from: picked.from,
      to: picked.to,
      promotion: picked.candidate.isPromotion ? 'q' : undefined,
    };
  }

  const botColor = state.turn;
  let bestScore = -Infinity;
  let bestMoves: { from: ChessSquare; to: ChessSquare; promotion?: ChessPieceType }[] = [];

  for (const m of all) {
    const res = applyChessMove(state, m.from, m.to, m.candidate.isPromotion ? 'q' : undefined);
    if (!res.ok) continue;
    let score = evaluateBoard(res.state.board, botColor);
    if (res.state.status === 'checkmate') {
      score = 99999;
    } else if (res.state.status === 'stalemate') {
      score = 0;
    } else {
      // 1-ply opponent reply lookahead
      const oppMoves = getAllLegalMoves(res.state).slice(0, 24);
      let worstReply = score;
      for (const om of oppMoves) {
        if (!om.candidate.isCapture && res.state.inCheck !== res.state.turn) continue;
        const r2 = applyChessMove(
          res.state,
          om.from,
          om.to,
          om.candidate.isPromotion ? 'q' : undefined
        );
        if (!r2.ok) continue;
        const s2 =
          r2.state.status === 'checkmate' ? -99999 : evaluateBoard(r2.state.board, botColor);
        if (s2 < worstReply) worstReply = s2;
      }
      score = worstReply;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMoves = [
        { from: m.from, to: m.to, promotion: m.candidate.isPromotion ? 'q' : undefined },
      ];
    } else if (score === bestScore) {
      bestMoves.push({
        from: m.from,
        to: m.to,
        promotion: m.candidate.isPromotion ? 'q' : undefined,
      });
    }
  }

  if (bestMoves.length === 0) return null;
  return bestMoves[Math.floor(Math.random() * bestMoves.length)];
}
