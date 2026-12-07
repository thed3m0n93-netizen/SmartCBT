import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyChessMove,
  createInitialChessState,
  getLegalMovesForSquare,
  pickBotChessMove,
} from './chessEngine.js';

test("chessEngine detects Fool's Mate accurately", () => {
  let state = createInitialChessState();
  // 1. f3 e5 2. g4 Qh4#
  let res = applyChessMove(state, { r: 6, c: 5 }, { r: 5, c: 5 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  state = res.state;

  res = applyChessMove(state, { r: 1, c: 4 }, { r: 3, c: 4 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  state = res.state;

  res = applyChessMove(state, { r: 6, c: 6 }, { r: 4, c: 6 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  state = res.state;

  res = applyChessMove(state, { r: 0, c: 3 }, { r: 4, c: 7 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  state = res.state;

  assert.equal(state.status, 'checkmate');
  assert.equal(state.winner, 'b');
  assert.equal(state.history[3].san, 'Qh4#');
});

test('chessEngine enforces castling legality and rook placement', () => {
  let state = createInitialChessState();
  // Clear f1, g1 via legal moves: 1. e4 e5 2. Bc4 Bc5 3. Nf3 Nf6 4. O-O
  const seq: [{ r: number; c: number }, { r: number; c: number }][] = [
    [{ r: 6, c: 4 }, { r: 4, c: 4 }],
    [{ r: 1, c: 4 }, { r: 3, c: 4 }],
    [{ r: 7, c: 5 }, { r: 4, c: 2 }],
    [{ r: 0, c: 5 }, { r: 3, c: 2 }],
    [{ r: 7, c: 6 }, { r: 5, c: 5 }],
    [{ r: 0, c: 6 }, { r: 2, c: 5 }],
  ];
  for (const [f, t] of seq) {
    const r = applyChessMove(state, f, t);
    assert.equal(r.ok, true);
    if (r.ok) state = r.state;
  }

  const kingMoves = getLegalMovesForSquare(state, 7, 4);
  assert.ok(kingMoves.some((m) => m.r === 7 && m.c === 6 && m.isCastle === 'K'));

  const castleRes = applyChessMove(state, { r: 7, c: 4 }, { r: 7, c: 6 });
  assert.equal(castleRes.ok, true);
  if (!castleRes.ok) return;
  assert.equal(castleRes.state.board[7][6]?.type, 'k');
  assert.equal(castleRes.state.board[7][5]?.type, 'r');
  assert.equal(castleRes.move.san, 'O-O');
});

test('chessEngine handles en passant and bot pick', () => {
  let state = createInitialChessState();
  const seq: [{ r: number; c: number }, { r: number; c: number }][] = [
    [{ r: 6, c: 4 }, { r: 4, c: 4 }],
    [{ r: 1, c: 0 }, { r: 2, c: 0 }],
    [{ r: 4, c: 4 }, { r: 3, c: 4 }],
    [{ r: 1, c: 3 }, { r: 3, c: 3 }],
  ];
  for (const [f, t] of seq) {
    const r = applyChessMove(state, f, t);
    assert.equal(r.ok, true);
    if (r.ok) state = r.state;
  }

  const ep = applyChessMove(state, { r: 3, c: 4 }, { r: 2, c: 3 });
  assert.equal(ep.ok, true);
  if (!ep.ok) return;
  assert.equal(ep.state.board[3][3], null);
  assert.equal(ep.state.board[2][3]?.color, 'w');

  const botMove = pickBotChessMove(ep.state, 'medium');
  assert.ok(botMove !== null);
});
