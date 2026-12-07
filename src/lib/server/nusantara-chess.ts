import {
  applyChessMove,
  createInitialChessState,
  pickBotChessMove,
  type ChessBoardState,
  type ChessColor,
  type ChessPieceType,
  type ChessSquare,
} from "../../game/nusantara/chessEngine.js";
import { CHESS_TABLES } from "../../game/nusantara/schoolMap.js";
import type {
  ChessMatchResult,
  ChessSeatInfo,
  ChessTableSnapshot,
} from "../../game/nusantara/types.js";

interface InternalChessTable {
  tableId: number;
  label: string;
  white: ChessSeatInfo | null;
  black: ChessSeatInfo | null;
  boardState: ChessBoardState;
  result: ChessMatchResult;
}

export interface ChessRewardGrant {
  socketId: string;
  xp: number;
  money: number;
  reason: string;
}

export class NusantaraChessManager {
  private rooms = new Map<string, Map<number, InternalChessTable>>();

  private ensureRoom(room: string): Map<number, InternalChessTable> {
    let tables = this.rooms.get(room);
    if (!tables) {
      tables = new Map<number, InternalChessTable>();
      for (const def of CHESS_TABLES) {
        tables.set(def.tableId, {
          tableId: def.tableId,
          label: def.label,
          white: null,
          black: null,
          boardState: createInitialChessState(),
          result: { status: "waiting", winnerColor: null, winnerName: null, reason: null },
        });
      }
      this.rooms.set(room, tables);
    }
    return tables;
  }

  private toSnapshot(table: InternalChessTable): ChessTableSnapshot {
    return {
      tableId: table.tableId,
      label: table.label,
      white: table.white ? { ...table.white } : null,
      black: table.black ? { ...table.black } : null,
      boardState: table.boardState,
      result: { ...table.result },
    };
  }

  snapshotRoom(room: string): ChessTableSnapshot[] {
    const tables = this.ensureRoom(room);
    return Array.from(tables.values()).map((t) => this.toSnapshot(t));
  }

  joinTable(
    room: string,
    tableId: number,
    player: { socketId: string; userId: string; name: string },
    preferredColor?: ChessColor
  ): {
    ok: boolean;
    error?: string;
    assignedColor?: ChessColor;
    started?: boolean;
    tables: ChessTableSnapshot[];
  } {
    const tables = this.ensureRoom(room);
    const target = tables.get(tableId);
    if (!target) {
      return { ok: false, error: "Meja catur tidak ditemukan.", tables: this.snapshotRoom(room) };
    }

    // Already seated at this table?
    if (target.white?.socketId === player.socketId) {
      return { ok: true, assignedColor: "w", started: target.result.status === "playing", tables: this.snapshotRoom(room) };
    }
    if (target.black?.socketId === player.socketId && !target.black.isBot) {
      return { ok: true, assignedColor: "b", started: target.result.status === "playing", tables: this.snapshotRoom(room) };
    }

    // Remove from any other table in the room before joining a new one
    for (const other of tables.values()) {
      if (other.tableId !== tableId) {
        this.leaveTable(room, other.tableId, player.socketId);
      }
    }

    // Evict bot seat if a real human classmate joins the second seat
    if (target.black?.isBot && target.white && target.white.socketId !== player.socketId) {
      target.black = null;
    }

    let color: ChessColor | null = null;
    if (preferredColor === "w" && !target.white) color = "w";
    else if (preferredColor === "b" && !target.black) color = "b";
    else if (!target.white) color = "w";
    else if (!target.black) color = "b";

    if (!color) {
      return {
        ok: false,
        error: `${target.label} sedang penuh. Pilih meja lain atau tonton duel.`,
        tables: this.snapshotRoom(room),
      };
    }

    const seat: ChessSeatInfo = {
      socketId: player.socketId,
      userId: player.userId,
      name: player.name,
    };
    if (color === "w") target.white = seat;
    else target.black = seat;

    let started = false;
    if (target.white && target.black) {
      target.boardState = createInitialChessState();
      target.result = {
        status: "playing",
        winnerColor: null,
        winnerName: null,
        reason: null,
      };
      started = true;
    } else {
      target.boardState = createInitialChessState();
      target.result = {
        status: "waiting",
        winnerColor: null,
        winnerName: null,
        reason: null,
      };
    }

    return { ok: true, assignedColor: color, started, tables: this.snapshotRoom(room) };
  }

  startBotMatch(
    room: string,
    tableId: number,
    player: { socketId: string; userId: string; name: string },
    difficulty: "easy" | "medium" = "medium"
  ): { ok: boolean; error?: string; tables: ChessTableSnapshot[] } {
    const tables = this.ensureRoom(room);
    const target = tables.get(tableId);
    if (!target) {
      return { ok: false, error: "Meja catur tidak ditemukan.", tables: this.snapshotRoom(room) };
    }

    const otherHumanSitting =
      (target.white && target.white.socketId !== player.socketId && !target.white.isBot) ||
      (target.black && target.black.socketId !== player.socketId && !target.black.isBot);

    if (otherHumanSitting) {
      return {
        ok: false,
        error: "Ada siswa lain di meja ini. Tantang langsung atau pilih meja kosong!",
        tables: this.snapshotRoom(room),
      };
    }

    for (const other of tables.values()) {
      if (other.tableId !== tableId) {
        this.leaveTable(room, other.tableId, player.socketId);
      }
    }

    target.white = {
      socketId: player.socketId,
      userId: player.userId,
      name: player.name,
    };
    target.black = {
      socketId: `bot-${room}-${tableId}`,
      userId: "bot",
      name: difficulty === "easy" ? "Bot Nusantara (Santai)" : "Bot Nusantara (Cerdas)",
      isBot: true,
      difficulty,
    };
    target.boardState = createInitialChessState();
    target.result = {
      status: "playing",
      winnerColor: null,
      winnerName: null,
      reason: null,
    };

    return { ok: true, tables: this.snapshotRoom(room) };
  }

  private buildFinishRewards(table: InternalChessTable): ChessRewardGrant[] {
    const rewards: ChessRewardGrant[] = [];
    if (table.result.status !== "finished") return rewards;

    const { winnerColor } = table.result;
    if (winnerColor === "draw") {
      if (table.white && !table.white.isBot) {
        rewards.push({
          socketId: table.white.socketId,
          xp: 20,
          money: 500,
          reason: `Seri di ${table.label}! +20 XP & Rp 500`,
        });
      }
      if (table.black && !table.black.isBot) {
        rewards.push({
          socketId: table.black.socketId,
          xp: 20,
          money: 500,
          reason: `Seri di ${table.label}! +20 XP & Rp 500`,
        });
      }
      return rewards;
    }

    const winnerSeat = winnerColor === "w" ? table.white : table.black;
    const loserSeat = winnerColor === "w" ? table.black : table.white;

    if (winnerSeat && !winnerSeat.isBot) {
      const vsHumanBonus = loserSeat && !loserSeat.isBot ? 2500 : 1500;
      const xpBonus = loserSeat && !loserSeat.isBot ? 60 : 40;
      rewards.push({
        socketId: winnerSeat.socketId,
        xp: xpBonus,
        money: vsHumanBonus,
        reason: `Menang Duel Catur (${table.label})! +${xpBonus} XP & Rp ${vsHumanBonus.toLocaleString("id-ID")}`,
      });
    }
    if (loserSeat && !loserSeat.isBot) {
      rewards.push({
        socketId: loserSeat.socketId,
        xp: 10,
        money: 250,
        reason: `Partisipasi Catur (${table.label}) · +10 XP & Rp 250`,
      });
    }
    return rewards;
  }

  private evaluateOutcome(table: InternalChessTable): {
    rewards: ChessRewardGrant[];
    finishedResult: ChessMatchResult | null;
  } {
    const st = table.boardState;
    if (st.status === "checkmate" && st.winner) {
      const winnerSeat = st.winner === "w" ? table.white : table.black;
      table.result = {
        status: "finished",
        winnerColor: st.winner,
        winnerName: winnerSeat?.name ?? (st.winner === "w" ? "Putih" : "Hitam"),
        reason: "Skakmat!",
      };
      return { rewards: this.buildFinishRewards(table), finishedResult: table.result };
    }
    if (st.status === "stalemate" || st.status === "draw_insufficient") {
      table.result = {
        status: "finished",
        winnerColor: "draw",
        winnerName: null,
        reason: st.status === "stalemate" ? "Seri (Stalemate)" : "Seri (Bidak tidak cukup)",
      };
      return { rewards: this.buildFinishRewards(table), finishedResult: table.result };
    }
    return { rewards: [], finishedResult: null };
  }

  makeMove(
    room: string,
    tableId: number,
    socketId: string,
    from: ChessSquare,
    to: ChessSquare,
    promotion?: ChessPieceType
  ): {
    ok: boolean;
    error?: string;
    tables: ChessTableSnapshot[];
    rewards: ChessRewardGrant[];
    needsBotReply: boolean;
    announcement?: string;
  } {
    const tables = this.ensureRoom(room);
    const table = tables.get(tableId);
    if (!table) {
      return { ok: false, error: "Meja catur tidak ditemukan.", tables: this.snapshotRoom(room), rewards: [], needsBotReply: false };
    }
    if (table.result.status !== "playing") {
      return { ok: false, error: "Pertandingan belum dimulai atau sudah selesai.", tables: this.snapshotRoom(room), rewards: [], needsBotReply: false };
    }

    const activeSeat = table.boardState.turn === "w" ? table.white : table.black;
    if (!activeSeat || activeSeat.isBot || activeSeat.socketId !== socketId) {
      return { ok: false, error: "Bukan giliran Anda di meja ini.", tables: this.snapshotRoom(room), rewards: [], needsBotReply: false };
    }

    const applied = applyChessMove(table.boardState, from, to, promotion);
    if (!applied.ok) {
      return { ok: false, error: applied.error, tables: this.snapshotRoom(room), rewards: [], needsBotReply: false };
    }

    table.boardState = applied.state;
    const { rewards, finishedResult } = this.evaluateOutcome(table);

    let announcement: string | undefined;
    if (finishedResult) {
      announcement = finishedResult.winnerColor === "draw"
        ? `Duel Catur di ${table.label} berakhir ${finishedResult.reason}.`
        : `${finishedResult.winnerName} memenangkan duel catur di ${table.label} (${finishedResult.reason})!`;
    }

    const needsBotReply =
      !finishedResult &&
      Boolean(table.black?.isBot) &&
      table.boardState.turn === "b";

    return {
      ok: true,
      tables: this.snapshotRoom(room),
      rewards,
      needsBotReply,
      announcement,
    };
  }

  executeBotReply(
    room: string,
    tableId: number
  ): {
    moved: boolean;
    tables: ChessTableSnapshot[];
    rewards: ChessRewardGrant[];
    announcement?: string;
  } {
    const tables = this.ensureRoom(room);
    const table = tables.get(tableId);
    if (
      !table ||
      table.result.status !== "playing" ||
      !table.black?.isBot ||
      table.boardState.turn !== "b"
    ) {
      return { moved: false, tables: this.snapshotRoom(room), rewards: [] };
    }

    const botMove = pickBotChessMove(table.boardState, table.black.difficulty ?? "medium");
    if (!botMove) {
      return { moved: false, tables: this.snapshotRoom(room), rewards: [] };
    }

    const applied = applyChessMove(
      table.boardState,
      botMove.from,
      botMove.to,
      botMove.promotion
    );
    if (!applied.ok) {
      return { moved: false, tables: this.snapshotRoom(room), rewards: [] };
    }

    table.boardState = applied.state;
    const { rewards, finishedResult } = this.evaluateOutcome(table);
    let announcement: string | undefined;
    if (finishedResult) {
      announcement =
        finishedResult.winnerColor === "draw"
          ? `Duel Catur di ${table.label} berakhir ${finishedResult.reason}.`
          : `${finishedResult.winnerName} menang di ${table.label} (${finishedResult.reason})!`;
    }

    return {
      moved: true,
      tables: this.snapshotRoom(room),
      rewards,
      announcement,
    };
  }

  resignMatch(
    room: string,
    tableId: number,
    socketId: string
  ): {
    ok: boolean;
    tables: ChessTableSnapshot[];
    rewards: ChessRewardGrant[];
    announcement?: string;
  } {
    const tables = this.ensureRoom(room);
    const table = tables.get(tableId);
    if (!table || table.result.status !== "playing") {
      return { ok: false, tables: this.snapshotRoom(room), rewards: [] };
    }

    const isWhite = table.white?.socketId === socketId;
    const isBlack = table.black?.socketId === socketId && !table.black.isBot;
    if (!isWhite && !isBlack) {
      return { ok: false, tables: this.snapshotRoom(room), rewards: [] };
    }

    const winnerColor: ChessColor = isWhite ? "b" : "w";
    const winnerSeat = winnerColor === "w" ? table.white : table.black;
    const loserSeat = isWhite ? table.white : table.black;
    table.result = {
      status: "finished",
      winnerColor,
      winnerName: winnerSeat?.name ?? (winnerColor === "w" ? "Putih" : "Hitam"),
      reason: `${loserSeat?.name ?? "Lawan"} menyerah`,
    };
    const rewards = this.buildFinishRewards(table);

    return {
      ok: true,
      tables: this.snapshotRoom(room),
      rewards,
      announcement: `${table.result.winnerName} memenangkan catur di ${table.label} karena lawan menyerah.`,
    };
  }

  rematchTable(
    room: string,
    tableId: number,
    socketId: string
  ): { ok: boolean; tables: ChessTableSnapshot[] } {
    const tables = this.ensureRoom(room);
    const table = tables.get(tableId);
    if (!table) return { ok: false, tables: this.snapshotRoom(room) };

    const isPlayer =
      table.white?.socketId === socketId ||
      (table.black?.socketId === socketId && !table.black.isBot);
    if (!isPlayer) return { ok: false, tables: this.snapshotRoom(room) };

    // Swap colors cleanly on PvP rematch so both get a turn as White
    if (table.white && table.black && !table.black.isBot) {
      const prevWhite = table.white;
      table.white = table.black;
      table.black = prevWhite;
    }

    table.boardState = createInitialChessState();
    table.result =
      table.white && table.black
        ? { status: "playing", winnerColor: null, winnerName: null, reason: null }
        : { status: "waiting", winnerColor: null, winnerName: null, reason: null };

    return { ok: true, tables: this.snapshotRoom(room) };
  }

  leaveTable(
    room: string,
    tableId: number,
    socketId: string
  ): {
    changed: boolean;
    tables: ChessTableSnapshot[];
    rewards: ChessRewardGrant[];
    announcement?: string;
  } {
    const tables = this.ensureRoom(room);
    const table = tables.get(tableId);
    if (!table) return { changed: false, tables: this.snapshotRoom(room), rewards: [] };

    const wasWhite = table.white?.socketId === socketId;
    const wasBlack = table.black?.socketId === socketId && !table.black.isBot;
    if (!wasWhite && !wasBlack) {
      return { changed: false, tables: this.snapshotRoom(room), rewards: [] };
    }

    let rewards: ChessRewardGrant[] = [];
    let announcement: string | undefined;

    if (table.result.status === "playing") {
      const winnerColor: ChessColor = wasWhite ? "b" : "w";
      const winnerSeat = winnerColor === "w" ? table.white : table.black;
      const leaverName = (wasWhite ? table.white?.name : table.black?.name) ?? "Pemain";
      if (winnerSeat && !winnerSeat.isBot) {
        table.result = {
          status: "finished",
          winnerColor,
          winnerName: winnerSeat.name,
          reason: `${leaverName} meninggalkan meja`,
        };
        rewards = this.buildFinishRewards(table);
        announcement = `${winnerSeat.name} menang di ${table.label} karena ${leaverName} meninggalkan papan.`;
      } else {
        table.result = { status: "waiting", winnerColor: null, winnerName: null, reason: null };
        table.boardState = createInitialChessState();
      }
    }

    if (wasWhite) table.white = null;
    if (wasBlack) table.black = null;

    if (table.black?.isBot && !table.white) {
      table.black = null;
    }
    if (!table.white && !table.black) {
      table.boardState = createInitialChessState();
      table.result = { status: "waiting", winnerColor: null, winnerName: null, reason: null };
    }

    return {
      changed: true,
      tables: this.snapshotRoom(room),
      rewards,
      announcement,
    };
  }

  cleanupPlayerDisconnect(
    room: string,
    socketId: string
  ): {
    changed: boolean;
    tables: ChessTableSnapshot[];
    rewards: ChessRewardGrant[];
    announcements: string[];
  } {
    const tables = this.rooms.get(room);
    if (!tables) return { changed: false, tables: [], rewards: [], announcements: [] };

    let changed = false;
    const rewards: ChessRewardGrant[] = [];
    const announcements: string[] = [];

    for (const table of tables.values()) {
      const res = this.leaveTable(room, table.tableId, socketId);
      if (res.changed) {
        changed = true;
        rewards.push(...res.rewards);
        if (res.announcement) announcements.push(res.announcement);
      }
    }

    return {
      changed,
      tables: this.snapshotRoom(room),
      rewards,
      announcements,
    };
  }
}
