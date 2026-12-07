/**
 * SmartCBT — Nusantara High game server (modularized & strict class-room isolation).
 *
 * Modules:
 *  - `nusantara-rooms.ts` — Pure class-room resolution & in-memory room registry.
 *  - `nusantara-store.ts` — SQL repository (`game_nusantara_state`, `student_profiles`).
 *  - `nusantara-game.ts`  — Socket.IO gateway, room-scoped event dispatcher,
 *                           world schedule/payday loops, and health route.
 */

import type { Server as HttpServer } from "node:http";
import type { Server as HttpsServer } from "node:https";
import type { Http2Server, Http2SecureServer } from "node:http2";
import { Server, type Socket } from "socket.io";
import { getSession } from "./auth-session.js";
import { addRoute, json, type AuthenticatedRequest } from "./utils.js";
import type { GameStateRow } from "./nusantara-store.js";
import {
  NusantaraRoomRegistry,
  resolveLobbyDescriptor,
  type LobbyDescriptor,
  type StudentClassProfileRow,
} from "./nusantara-rooms.js";
import {
  fetchStudentClassProfile,
  loadGameState,
  saveGameState,
} from "./nusantara-store.js";
import {
  MAP_SIZE,
  QUIZ_BANK,
  SCHEDULES,
  buildSchoolMap,
  getZoneName,
  type BagStyle,
  type Direction,
  type EyeStyle,
  type GlassesStyle,
  type HairStyle,
  type HeadAccessory,
  type PlayerRole,
  type PlayerState,
  type ShoeStyle,
} from "../../game/nusantara/schoolMap.js";
import type { ChessPieceType, ChessSquare } from "../../game/nusantara/chessEngine.js";
import type { ChatMessage, SoccerTeam } from "../../game/nusantara/types.js";
import { NusantaraChessManager, type ChessRewardGrant } from "./nusantara-chess.js";
import { NusantaraSoccerManager } from "./nusantara-soccer.js";

export const GAME_SOCKET_PATH = "/game-socket.io";

const schoolMap = buildSchoolMap();
const registry = new NusantaraRoomRegistry();

let scheduleIndex = 0;
let scheduleTimer = SCHEDULES[0].duration;

let attached: Server | null = null;
let loopsStarted = false;

const VALID_UNIFORMS: PlayerRole[] = ["sma", "smp", "osis", "guru"];
const VALID_HAIR_STYLES: HairStyle[] = [
  "short",
  "spiky",
  "bob",
  "ponytail",
  "long",
  "hijab",
  "hijab_shawl",
];
const VALID_EYE_STYLES: EyeStyle[] = ["normal", "cheerful", "cool", "focused"];
const VALID_GLASSES: GlassesStyle[] = ["none", "round", "square", "shades"];
const VALID_HEAD_ACCESSORIES: HeadAccessory[] = [
  "none",
  "cap",
  "headband",
  "ribbon",
  "peci",
  "brooch",
];
const VALID_BAG_STYLES: BagStyle[] = ["none", "backpack", "sling", "tote"];
const VALID_SHOE_STYLES: ShoeStyle[] = ["sneakers", "loafers", "sport"];
const VALID_DIRS: Direction[] = ["n", "s", "e", "w"];
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export interface CosmeticPayload {
  role?: string;
  hairStyle?: string;
  hairColor?: string;
  skinColor?: string;
  eyeStyle?: string;
  glasses?: string;
  headAccessory?: string;
  bagStyle?: string;
  shoeStyle?: string;
  accentColor?: string;
}

export interface ResolvedCosmetics {
  role: PlayerRole;
  hairStyle: HairStyle;
  hairColor: string;
  skinColor: string;
  eyeStyle: EyeStyle;
  glasses: GlassesStyle;
  headAccessory: HeadAccessory;
  bagStyle: BagStyle;
  shoeStyle: ShoeStyle;
  accentColor: string;
}

function pickValid<T extends string>(
  list: readonly T[],
  incoming: unknown,
  fallback: unknown,
  def: T
): T {
  if (typeof incoming === "string" && list.includes(incoming as T)) return incoming as T;
  if (typeof fallback === "string" && list.includes(fallback as T)) return fallback as T;
  return def;
}

export function resolveCosmetics(
  payload?: CosmeticPayload | null,
  fallback?: {
    role?: string | null;
    hairStyle?: string | null;
    hairColor?: string | null;
    skinColor?: string | null;
    eyeStyle?: string | null;
    glasses?: string | null;
    headAccessory?: string | null;
    bagStyle?: string | null;
    shoeStyle?: string | null;
    accentColor?: string | null;
  } | null
): ResolvedCosmetics {
  const role = pickValid(VALID_UNIFORMS, payload?.role, fallback?.role, "sma");
  const hairStyle = pickValid(VALID_HAIR_STYLES, payload?.hairStyle, fallback?.hairStyle, "short");

  const isHijab = hairStyle === "hijab" || hairStyle === "hijab_shawl";
  const defaultHairColor = isHijab ? "#f8fafc" : "#1e293b";
  const hairColor = HEX_COLOR.test(String(payload?.hairColor ?? ""))
    ? String(payload?.hairColor)
    : HEX_COLOR.test(String(fallback?.hairColor ?? ""))
      ? String(fallback?.hairColor)
      : defaultHairColor;

  const skinColor = HEX_COLOR.test(String(payload?.skinColor ?? ""))
    ? String(payload?.skinColor)
    : HEX_COLOR.test(String(fallback?.skinColor ?? ""))
      ? String(fallback?.skinColor)
      : "#f6d198";

  const eyeStyle = pickValid(VALID_EYE_STYLES, payload?.eyeStyle, fallback?.eyeStyle, "normal");
  const glasses = pickValid(VALID_GLASSES, payload?.glasses, fallback?.glasses, "none");
  const headAccessory = pickValid(
    VALID_HEAD_ACCESSORIES,
    payload?.headAccessory,
    fallback?.headAccessory,
    "none"
  );
  const bagStyle = pickValid(VALID_BAG_STYLES, payload?.bagStyle, fallback?.bagStyle, "none");
  const shoeStyle = pickValid(VALID_SHOE_STYLES, payload?.shoeStyle, fallback?.shoeStyle, "sneakers");
  const accentColor = HEX_COLOR.test(String(payload?.accentColor ?? ""))
    ? String(payload?.accentColor)
    : HEX_COLOR.test(String(fallback?.accentColor ?? ""))
      ? String(fallback?.accentColor)
      : "#0ea5e9";

  return {
    role,
    hairStyle,
    hairColor,
    skinColor,
    eyeStyle,
    glasses,
    headAccessory,
    bagStyle,
    shoeStyle,
    accentColor,
  };
}

function cosmeticsFromSavedRow(saved: GameStateRow | null) {
  if (!saved) return null;
  let extra: Record<string, unknown> = {};
  if (saved.cosmetics_json) {
    try {
      const parsed = JSON.parse(saved.cosmetics_json);
      if (parsed && typeof parsed === "object") extra = parsed;
    } catch {
      /* ignore malformed JSON */
    }
  }
  return {
    role: saved.uniform,
    hairStyle: saved.hair_style,
    hairColor: saved.hair_color,
    skinColor: saved.skin_color,
    eyeStyle: typeof extra.eyeStyle === "string" ? extra.eyeStyle : null,
    glasses: typeof extra.glasses === "string" ? extra.glasses : null,
    headAccessory: typeof extra.headAccessory === "string" ? extra.headAccessory : null,
    bagStyle: typeof extra.bagStyle === "string" ? extra.bagStyle : null,
    shoeStyle: typeof extra.shoeStyle === "string" ? extra.shoeStyle : null,
    accentColor: typeof extra.accentColor === "string" ? extra.accentColor : null,
  };
}

function isWalkableServer(wx: number, wy: number): boolean {
  const gx = Math.floor(wx);
  const gy = Math.floor(wy);
  if (gx < 0 || gy < 0 || gx >= MAP_SIZE || gy >= MAP_SIZE) return false;
  return !schoolMap.solid[gy][gx];
}

async function resolveAuthoritativeLobby(user: {
  id: string;
  role: string;
}): Promise<LobbyDescriptor> {
  if (user.role === "teacher" || user.role === "admin" || user.role === "super_admin") {
    return resolveLobbyDescriptor(user, null);
  }
  const profile: StudentClassProfileRow | null = await fetchStudentClassProfile(user.id);
  return resolveLobbyDescriptor(user, profile);
}

/** Ensures a socket leaves all rooms other than its own private socket.id room. */
async function leaveNonSelfRooms(socket: Socket): Promise<void> {
  const staleRooms = Array.from(socket.rooms).filter((r) => r !== socket.id);
  for (const room of staleRooms) {
    await socket.leave(room);
  }
}

/** Room-scoped broadcast helper so no player event ever leaks globally. */
function emitToRoom(io: Server, room: string, event: string, payload: unknown): void {
  io.to(room).emit(event, payload);
}

function emitToRoomExceptSender(
  socket: Socket,
  room: string,
  event: string,
  payload: unknown
): void {
  if (!socket.rooms.has(room)) return;
  socket.to(room).emit(event, payload);
}

/**
 * Evicts any pre-existing live socket belonging to the same userId before
 * registering a fresh connection, preventing duplicate ghost avatars when
 * a student opens a new tab or reconnects.
 */
function evictPreviousUserSockets(
  io: Server,
  roomRegistry: NusantaraRoomRegistry,
  userId: string,
  currentSocketId: string,
  onEvict?: (socketId: string, room: string) => void
): void {
  const existingIds = roomRegistry.findSocketsByUserId(userId);
  for (const oldSocketId of existingIds) {
    if (oldSocketId === currentSocketId) continue;
    const removed = roomRegistry.removePlayer(oldSocketId);
    if (removed) {
      onEvict?.(oldSocketId, removed.meta.room);
      emitToRoom(io, removed.meta.room, "playerLeft", oldSocketId);
      void saveGameState(removed.meta.userId, removed.player, removed.meta.classId);
    }
    const oldSocket = io.sockets.sockets.get(oldSocketId);
    if (oldSocket) {
      oldSocket.emit("joinError", {
        message: "Sesi game dibuka di tab atau perangkat lain.",
      });
      oldSocket.disconnect(true);
    }
  }
}

function registerHandlers(io: Server, roomRegistry: NusantaraRoomRegistry): () => void {
  const chessManager = new NusantaraChessManager();
  const soccerManager = new NusantaraSoccerManager();
  const roomChatHistory = new Map<string, ChatMessage[]>();
  const botTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const recordRoomChat = (room: string, msg: ChatMessage) => {
    const list = roomChatHistory.get(room) ?? [];
    list.push(msg);
    if (list.length > 50) {
      list.splice(0, list.length - 50);
    }
    roomChatHistory.set(room, list);
  };

  const emitRoomSystemChat = (room: string, text: string) => {
    const msg: ChatMessage = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text,
      system: true,
      timestamp: Date.now(),
      channel: "campus",
    };
    recordRoomChat(room, msg);
    emitToRoom(io, room, "systemChat", text);
  };

  const applyChessRewards = (rewards: ChessRewardGrant[]) => {
    for (const r of rewards) {
      const targetEntry = roomRegistry.getPlayer(r.socketId);
      if (!targetEntry) continue;
      targetEntry.player.xp += r.xp;
      targetEntry.player.money += r.money;
      io.to(r.socketId).emit("statsUpdate", {
        xp: targetEntry.player.xp,
        money: targetEntry.player.money,
      });
      io.to(r.socketId).emit("actionFeedback", {
        ok: true,
        message: r.reason,
      });
    }
  };

  const cleanupSocketGames = (socketId: string, room: string) => {
    const chessCleanup = chessManager.cleanupPlayerDisconnect(room, socketId);
    if (chessCleanup.changed) {
      applyChessRewards(chessCleanup.rewards);
      for (const msg of chessCleanup.announcements) {
        emitRoomSystemChat(room, msg);
      }
      emitToRoom(io, room, "chess:state", {
        room,
        tables: chessCleanup.tables,
      });
    }
    if (soccerManager.removePlayer(room, socketId)) {
      emitToRoom(io, room, "soccer:state", {
        room,
        ...soccerManager.snapshotRoom(room),
      });
    }
  };

  let soccerTickCount = 0;
  const soccerInterval = setInterval(() => {
    if (roomRegistry.onlineCount === 0) return;
    soccerTickCount = (soccerTickCount + 1) % 20;
    const decrementClock = soccerTickCount === 0;

    const byRoom = new Map<
      string,
      { id: string; name: string; wx: number; wy: number; dir: Direction; moving: boolean; sprinting: boolean }[]
    >();
    roomRegistry.forEachConnection((player, meta, socketId) => {
      let arr = byRoom.get(meta.room);
      if (!arr) {
        arr = [];
        byRoom.set(meta.room, arr);
      }
      arr.push({
        id: socketId,
        name: player.name,
        wx: player.wx,
        wy: player.wy,
        dir: player.dir,
        moving: player.moving,
        sprinting: player.sprinting,
      });
    });

    for (const [room, roomPlayers] of byRoom.entries()) {
      const step = soccerManager.stepRoom(room, roomPlayers, 0.05, decrementClock);
      if (step.dirty) {
        emitToRoom(io, room, "soccer:state", {
          room,
          ...step.snapshot,
        });
      }
      if (step.goal) {
        emitToRoom(io, room, "soccer:goal", {
          room,
          ...step.goal,
        });
        emitRoomSystemChat(
          room,
          `⚽ ${step.goal.banner} · Skor: Merah ${step.goal.scoreRed} - ${step.goal.scoreBlue} Biru`
        );
        // Grant XP & money rewards to scorer and teammates
        const scoringTeam = step.goal.scoringTeam;
        const scorerId = step.goal.scorerId;
        for (const rp of roomPlayers) {
          const entry = roomRegistry.getPlayer(rp.id);
          if (!entry) continue;
          const playerTeam = step.snapshot.teams[rp.id];
          if (rp.id === scorerId) {
            entry.player.xp += 40;
            entry.player.money += 1000;
            io.to(rp.id).emit("statsUpdate", { xp: entry.player.xp, money: entry.player.money });
            io.to(rp.id).emit("actionFeedback", { ok: true, message: "GOOOL! +40 XP & Rp 1.000" });
          } else if (playerTeam === scoringTeam) {
            entry.player.xp += 15;
            entry.player.money += 300;
            io.to(rp.id).emit("statsUpdate", { xp: entry.player.xp, money: entry.player.money });
          }
        }
      }
      if (step.matchEnded) {
        const winnerLabel =
          step.matchEnded.winnerTeam === "red"
            ? "Tim Merah Menang"
            : step.matchEnded.winnerTeam === "blue"
            ? "Tim Biru Menang"
            : "Pertandingan Seri";
        emitRoomSystemChat(
          room,
          `🏁 Peluit Akhir Sepak Bola (${step.matchEnded.scoreRed} - ${step.matchEnded.scoreBlue}): ${winnerLabel}!`
        );
        if (step.matchEnded.winnerTeam !== "draw") {
          for (const rp of roomPlayers) {
            if (step.snapshot.teams[rp.id] === step.matchEnded.winnerTeam) {
              const entry = roomRegistry.getPlayer(rp.id);
              if (!entry) continue;
              entry.player.xp += 60;
              entry.player.money += 2500;
              io.to(rp.id).emit("statsUpdate", { xp: entry.player.xp, money: entry.player.money });
              io.to(rp.id).emit("actionFeedback", {
                ok: true,
                message: "Juara Pertandingan Sepak Bola! +60 XP & Rp 2.500",
              });
            }
          }
        }
      }
    }
  }, 50);
  soccerInterval.unref?.();

  const disposeHandlers = () => {
    clearInterval(soccerInterval);
    for (const timer of botTimers.values()) {
      clearTimeout(timer);
    }
    botTimers.clear();
  };
  io.use((socket, next) => {
    const token = String((socket.handshake.auth as any)?.token ?? "").trim();
    const user = getSession(token || undefined);
    if (!user) {
      next(new Error("UNAUTHORIZED_GAME_SESSION"));
      return;
    }
    (socket.data as any).smartcbtUser = user;
    next();
  });

  io.on("connection", (socket: Socket) => {
    socket.on("joinGame", async (payload?: CosmeticPayload) => {
      const user = (socket.data as any).smartcbtUser as
        | { id: string; full_name?: string; username?: string; role: string }
        | undefined;
      if (!user) return;

      // If the exact same socket is already registered in a room and re-emits
      // joinGame (e.g., retry or appearance change), update in place rather than
      // silently dropping the request.
      const alreadyJoined = roomRegistry.getPlayer(socket.id);
      if (alreadyJoined) {
        const nextCosmetics = resolveCosmetics(payload, alreadyJoined.player);
        Object.assign(alreadyJoined.player, nextCosmetics);

        void saveGameState(
          alreadyJoined.meta.userId,
          alreadyJoined.player,
          alreadyJoined.meta.classId
        );

        socket.emit("initGame", {
          selfId: socket.id,
          players: roomRegistry.snapshotRoom(
            alreadyJoined.meta.room,
            alreadyJoined.meta.classId
          ),
          phase: SCHEDULES[scheduleIndex],
          timer: scheduleTimer,
          lobby: {
            room: alreadyJoined.meta.room,
            kind: alreadyJoined.meta.role === "student" ? "class" : "staff",
            label: alreadyJoined.meta.classLabel,
            classId: alreadyJoined.meta.classId,
          },
          profile: {
            name: alreadyJoined.player.name,
            xp: alreadyJoined.player.xp,
            money: alreadyJoined.player.money,
            restored: false,
          },
          chatHistory: roomChatHistory.get(alreadyJoined.meta.room) ?? [],
          chessTables: chessManager.snapshotRoom(alreadyJoined.meta.room),
          soccerState: soccerManager.snapshotRoom(alreadyJoined.meta.room),
        });
        emitToRoom(io, alreadyJoined.meta.room, "playerUpdated", {
          id: socket.id,
          room: alreadyJoined.meta.room,
          ...nextCosmetics,
        });
        return;
      }

      if (!roomRegistry.beginJoin(socket.id)) return;

      try {
        let lobby: LobbyDescriptor;
        try {
          lobby = await resolveAuthoritativeLobby(user);
        } catch (err) {
          console.error("[nusantara] resolve authoritative lobby failed:", err);
          if (socket.connected) {
            socket.emit("joinError", {
              message: "Gagal memverifikasi data kelas dari server. Coba masuk kembali.",
            });
          }
          return;
        }

        const saved = await loadGameState(user.id);
        if (!socket.connected) return;

        // Evict older tabs/connections of the same user only after DB verification succeeds.
        evictPreviousUserSockets(io, roomRegistry, user.id, socket.id, cleanupSocketGames);

        // NAMA SELALU dari akun — payload.name tidak pernah dibaca.
        const displayName =
          String(user.full_name || user.username || "Siswa").trim().slice(0, 24) || "Siswa";
        const cosmetics = resolveCosmetics(payload, cosmeticsFromSavedRow(saved));

        const savedX = Number(saved?.wx);
        const savedY = Number(saved?.wy);
        const useSaved =
          Number.isFinite(savedX) &&
          Number.isFinite(savedY) &&
          isWalkableServer(savedX, savedY);
        const spawnX = useSaved ? savedX : 15.5 + (Math.random() * 1.6 - 0.8);
        const spawnY = useSaved ? savedY : 39.5 + (Math.random() * 1.2 - 0.6);
        const dir = VALID_DIRS.includes(saved?.dir as Direction)
          ? (saved?.dir as Direction)
          : "s";

        const newPlayer: PlayerState = {
          id: socket.id,
          name: displayName,
          role: cosmetics.role,
          hairStyle: cosmetics.hairStyle,
          hairColor: cosmetics.hairColor,
          skinColor: cosmetics.skinColor,
          eyeStyle: cosmetics.eyeStyle,
          glasses: cosmetics.glasses,
          headAccessory: cosmetics.headAccessory,
          bagStyle: cosmetics.bagStyle,
          shoeStyle: cosmetics.shoeStyle,
          accentColor: cosmetics.accentColor,
          wx: spawnX,
          wy: spawnY,
          dir,
          moving: false,
          sprinting: false,
          sitting: false,
          jumpOffset: 0,
          xp: Math.max(0, Number(saved?.xp) || 0),
          money: Math.max(0, Number(saved?.money) || 10000),
          energy: 100,
        };

        await leaveNonSelfRooms(socket);
        if (!socket.connected) return;

        await socket.join(lobby.room);
        if (!socket.connected) return;

        roomRegistry.registerPlayer(socket.id, newPlayer, {
          userId: String(user.id),
          role: user.role,
          room: lobby.room,
          classId: lobby.classId,
          classLabel: lobby.label,
        });

        // Persist selected character immediately so reloads/re-entries remember it.
        void saveGameState(String(user.id), newPlayer, lobby.classId);

        socket.emit("initGame", {
          selfId: socket.id,
          players: roomRegistry.snapshotRoom(lobby.room, lobby.classId),
          phase: SCHEDULES[scheduleIndex],
          timer: scheduleTimer,
          lobby: {
            room: lobby.room,
            kind: lobby.kind,
            label: lobby.label,
            classId: lobby.classId,
          },
          profile: {
            name: displayName,
            xp: newPlayer.xp,
            money: newPlayer.money,
            restored: useSaved,
          },
          chatHistory: roomChatHistory.get(lobby.room) ?? [],
          chessTables: chessManager.snapshotRoom(lobby.room),
          soccerState: soccerManager.snapshotRoom(lobby.room),
        });

        emitToRoomExceptSender(socket, lobby.room, "playerJoined", {
          ...newPlayer,
          room: lobby.room,
        });
        emitRoomSystemChat(lobby.room, `${displayName} baru saja memasuki gerbang sekolah.`);
      } finally {
        roomRegistry.endJoin(socket.id);
      }
    });

    socket.on("updateAppearance", (payload?: CosmeticPayload) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { player: p, meta: m } = entry;
      const nextCosmetics = resolveCosmetics(payload, p);
      Object.assign(p, nextCosmetics);

      void saveGameState(m.userId, p, m.classId);
      emitToRoom(io, m.room, "playerUpdated", {
        id: socket.id,
        room: m.room,
        ...nextCosmetics,
      });
    });

    socket.on(
      "playerMove",
      (data?: {
        wx?: number;
        wy?: number;
        dir?: Direction;
        moving?: boolean;
        sprinting?: boolean;
        sitting?: boolean;
        jumpOffset?: number;
      }) => {
        const entry = roomRegistry.getPlayer(socket.id);
        if (!entry || !data) return;
        const { player: p, meta: m } = entry;

        const nextWx = Number(data.wx);
        const nextWy = Number(data.wy);
        if (Number.isFinite(nextWx) && Number.isFinite(nextWy)) {
          const clampedX = Math.max(1.2, Math.min(MAP_SIZE - 1.2, nextWx));
          const clampedY = Math.max(1.2, Math.min(MAP_SIZE - 1.2, nextWy));
          if (isWalkableServer(clampedX, clampedY)) {
            p.wx = clampedX;
            p.wy = clampedY;
          }
        }

        if (data.dir && VALID_DIRS.includes(data.dir)) p.dir = data.dir;
        p.moving = Boolean(data.moving);
        p.sprinting = Boolean(data.sprinting);
        p.sitting = Boolean(data.sitting);
        p.jumpOffset = Math.max(0, Math.min(60, Number(data.jumpOffset) || 0));

        emitToRoomExceptSender(socket, m.room, "playerMoved", {
          id: socket.id,
          room: m.room,
          wx: p.wx,
          wy: p.wy,
          dir: p.dir,
          moving: p.moving,
          sprinting: p.sprinting,
          sitting: p.sitting,
          jumpOffset: p.jumpOffset,
        });
      }
    );

    socket.on("chatMessage", (msg: unknown) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { player: p, meta: m } = entry;

      let rawText = "";
      let channel: "campus" | "team" = "campus";
      if (typeof msg === "string") {
        rawText = msg;
      } else if (msg && typeof msg === "object") {
        const obj = msg as { text?: unknown; channel?: unknown };
        rawText = typeof obj.text === "string" ? obj.text : "";
        if (obj.channel === "team") channel = "team";
      }
      const cleanMsg = rawText.trim().slice(0, 200);
      if (!cleanMsg) return;

      const timestamp = Date.now();
      const zone = getZoneName(p.wx, p.wy);
      const chatId = `${socket.id}-${timestamp}-${Math.random().toString(36).slice(2, 6)}`;

      recordRoomChat(m.room, {
        id: chatId,
        senderId: socket.id,
        sender: p.name,
        role: p.role,
        text: cleanMsg,
        timestamp,
        channel,
        zone,
      });

      emitToRoom(io, m.room, "chatBroadcast", {
        id: socket.id,
        msgId: chatId,
        room: m.room,
        name: p.name,
        role: p.role,
        text: cleanMsg,
        channel,
        zone,
        timestamp,
      });
    });

    socket.on("emote", (emoji: unknown) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry || typeof emoji !== "string") return;
      const { meta: m } = entry;
      const cleanEmoji = emoji.trim().slice(0, 4);
      if (!cleanEmoji) return;

      emitToRoom(io, m.room, "playerEmote", {
        id: socket.id,
        room: m.room,
        emoji: cleanEmoji,
      });
    });

    socket.on("interactAction", (actionType: unknown) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry || typeof actionType !== "string") return;
      const { player: p, meta: m } = entry;

      if (actionType !== "buy_food" && !roomRegistry.checkActionCooldown(socket.id, 800)) {
        return;
      }

      if (actionType === "study" || actionType === "read") {
        p.xp += 15;
        p.money += 250;
      } else if (actionType === "buy_food") {
        if (p.money < 2000) {
          socket.emit("actionFeedback", {
            ok: false,
            message: "Uang saku belum cukup (butuh Rp 2.000).",
          });
          return;
        }
        p.money -= 2000;
      } else if (actionType === "basketball") {
        p.xp += 10;
        const scored = Math.random() > 0.35;
        if (scored) p.xp += 5;
        emitToRoom(io, m.room, "worldEffect", {
          type: "basketball",
          room: m.room,
          playerId: socket.id,
          name: p.name,
          scored,
        });
      } else if (actionType === "locker") {
        p.money += 100;
      }

      socket.emit("statsUpdate", { xp: p.xp, money: p.money });
    });

    // ── Chess Duel Events (Room-scoped) ──
    socket.on(
      "chess:joinTable",
      (payload?: { tableId?: number; preferredColor?: "w" | "b" }) => {
        const entry = roomRegistry.getPlayer(socket.id);
        if (!entry) return;
        const { player: p, meta: m } = entry;
        const tableId = Number(payload?.tableId || 1);
        const res = chessManager.joinTable(
          m.room,
          tableId,
          { socketId: socket.id, userId: m.userId, name: p.name },
          payload?.preferredColor
        );
        if (!res.ok) {
          socket.emit("actionFeedback", { ok: false, message: res.error || "Gagal duduk di meja catur." });
          return;
        }
        emitToRoom(io, m.room, "chess:state", { room: m.room, tables: res.tables });
        if (res.started) {
          emitRoomSystemChat(m.room, `♟️ Duel Catur di Meja ${tableId} dimulai!`);
        }
      }
    );

    socket.on(
      "chess:startBot",
      (payload?: { tableId?: number; difficulty?: "easy" | "medium" }) => {
        const entry = roomRegistry.getPlayer(socket.id);
        if (!entry) return;
        const { player: p, meta: m } = entry;
        const tableId = Number(payload?.tableId || 1);
        const res = chessManager.startBotMatch(
          m.room,
          tableId,
          { socketId: socket.id, userId: m.userId, name: p.name },
          payload?.difficulty === "easy" ? "easy" : "medium"
        );
        if (!res.ok) {
          socket.emit("actionFeedback", { ok: false, message: res.error || "Tidak dapat memulai duel lawan Bot." });
          return;
        }
        emitToRoom(io, m.room, "chess:state", { room: m.room, tables: res.tables });
      }
    );

    socket.on(
      "chess:move",
      (payload?: {
        tableId?: number;
        from?: ChessSquare;
        to?: ChessSquare;
        promotion?: ChessPieceType;
      }) => {
        const entry = roomRegistry.getPlayer(socket.id);
        if (!entry || !payload?.from || !payload?.to) return;
        const { meta: m } = entry;
        const tableId = Number(payload.tableId || 1);
        const res = chessManager.makeMove(
          m.room,
          tableId,
          socket.id,
          payload.from,
          payload.to,
          payload.promotion
        );
        if (!res.ok) {
          socket.emit("actionFeedback", { ok: false, message: res.error || "Langkah catur tidak valid." });
          return;
        }
        emitToRoom(io, m.room, "chess:state", { room: m.room, tables: res.tables });
        applyChessRewards(res.rewards);
        if (res.announcement) {
          emitRoomSystemChat(m.room, `♟️ ${res.announcement}`);
        }

        if (res.needsBotReply) {
          const timerKey = `${m.room}:${tableId}`;
          const prevTimer = botTimers.get(timerKey);
          if (prevTimer) clearTimeout(prevTimer);
          const timer = setTimeout(() => {
            botTimers.delete(timerKey);
            const botRes = chessManager.executeBotReply(m.room, tableId);
            if (botRes.moved) {
              emitToRoom(io, m.room, "chess:state", { room: m.room, tables: botRes.tables });
              applyChessRewards(botRes.rewards);
              if (botRes.announcement) {
                emitRoomSystemChat(m.room, `♟️ ${botRes.announcement}`);
              }
            }
          }, 260);
          timer.unref?.();
          botTimers.set(timerKey, timer);
        }
      }
    );

    socket.on("chess:resign", (payload?: { tableId?: number }) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { meta: m } = entry;
      const tableId = Number(payload?.tableId || 1);
      const res = chessManager.resignMatch(m.room, tableId, socket.id);
      if (!res.ok) return;
      emitToRoom(io, m.room, "chess:state", { room: m.room, tables: res.tables });
      applyChessRewards(res.rewards);
      if (res.announcement) emitRoomSystemChat(m.room, `♟️ ${res.announcement}`);
    });

    socket.on("chess:rematch", (payload?: { tableId?: number }) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { meta: m } = entry;
      const tableId = Number(payload?.tableId || 1);
      const res = chessManager.rematchTable(m.room, tableId, socket.id);
      if (res.ok) {
        emitToRoom(io, m.room, "chess:state", { room: m.room, tables: res.tables });
      }
    });

    socket.on("chess:leaveTable", (payload?: { tableId?: number }) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { meta: m } = entry;
      const tableId = Number(payload?.tableId || 1);
      const res = chessManager.leaveTable(m.room, tableId, socket.id);
      if (res.changed) {
        emitToRoom(io, m.room, "chess:state", { room: m.room, tables: res.tables });
        applyChessRewards(res.rewards);
        if (res.announcement) emitRoomSystemChat(m.room, `♟️ ${res.announcement}`);
      }
    });

    socket.on("chess:challenge", (payload?: { targetId?: string; tableId?: number }) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry || !payload?.targetId) return;
      const { player: p, meta: m } = entry;
      const targetEntry = roomRegistry.getPlayer(payload.targetId);
      if (!targetEntry || targetEntry.meta.room !== m.room || payload.targetId === socket.id) {
        socket.emit("actionFeedback", { ok: false, message: "Pemain tidak ditemukan di lobi kelas ini." });
        return;
      }
      const tableId = Number(payload.tableId || 1);
      io.to(payload.targetId).emit("chess:challengeInvite", {
        fromId: socket.id,
        fromName: p.name,
        tableId,
        timestamp: Date.now(),
      });
      socket.emit("actionFeedback", {
        ok: true,
        message: `Undangan duel catur dikirim ke ${targetEntry.player.name}!`,
      });
    });

    // ── Interactive Soccer Field Events (Room-scoped) ──
    socket.on("soccer:joinTeam", (team: unknown) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { player: p, meta: m } = entry;
      const validTeam: SoccerTeam =
        team === "red" || team === "blue" ? team : "spectate";
      const snap = soccerManager.joinTeam(m.room, socket.id, validTeam);
      emitToRoom(io, m.room, "soccer:state", { room: m.room, ...snap });
      if (validTeam !== "spectate") {
        emitRoomSystemChat(
          m.room,
          `⚽ ${p.name} bergabung ke ${validTeam === "red" ? "Tim Merah" : "Tim Biru"}.`
        );
      }
    });

    socket.on(
      "soccer:kick",
      (payload?: { dirWx?: number; dirWy?: number; power?: number }) => {
        const entry = roomRegistry.getPlayer(socket.id);
        if (!entry) return;
        const { player: p, meta: m } = entry;
        const res = soccerManager.kickBall(
          m.room,
          {
            id: socket.id,
            name: p.name,
            wx: p.wx,
            wy: p.wy,
            dir: p.dir,
            moving: p.moving,
            sprinting: p.sprinting,
          },
          payload?.dirWx,
          payload?.dirWy,
          payload?.power
        );
        if (!res.ok) {
          socket.emit("actionFeedback", { ok: false, message: res.error || "Dekati bola untuk menendang." });
          return;
        }
        emitToRoom(io, m.room, "soccer:state", { room: m.room, ...res.snapshot });
      }
    );

    socket.on("soccer:reset", () => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { player: p, meta: m } = entry;
      const snap = soccerManager.resetBallToCenter(m.room);
      emitToRoom(io, m.room, "soccer:state", { room: m.room, ...snap });
      emitRoomSystemChat(m.room, `⚽ ${p.name} meletakkan bola kembali ke titik tengah.`);
    });

    socket.on("quizAnswer", (payload?: { questionId?: number; selectedIndex?: number }) => {
      const entry = roomRegistry.getPlayer(socket.id);
      if (!entry) return;
      const { player: p } = entry;
      const q = QUIZ_BANK.find((item) => item.id === payload?.questionId);
      if (!q) return;

      if (q.answerIndex === payload?.selectedIndex) {
        p.xp += 30;
        p.money += 1000;
        socket.emit("statsUpdate", { xp: p.xp, money: p.money });
        socket.emit("quizResult", {
          correct: true,
          message: "Jawaban benar! +30 XP & Rp 1.000",
        });
      } else {
        socket.emit("quizResult", {
          correct: false,
          message: `Kurang tepat. Jawaban benar: ${q.options[q.answerIndex]}`,
        });
      }
    });

    socket.on("disconnect", () => {
      const removed = roomRegistry.removePlayer(socket.id);
      if (!removed) return;
      const { player: p, meta: m } = removed;
      cleanupSocketGames(socket.id, m.room);
      emitRoomSystemChat(m.room, `${p.name} telah pulang dari sekolah.`);
      emitToRoom(io, m.room, "playerLeft", socket.id);
      void saveGameState(m.userId, p, m.classId);
    });
  });

  return disposeHandlers;
}

/** Interval dunia — sekali per proses. */
function startWorldLoops(io: Server): void {
  if (loopsStarted) return;
  loopsStarted = true;

  setInterval(() => {
    scheduleTimer -= 1;
    if (scheduleTimer <= 0) {
      scheduleIndex = (scheduleIndex + 1) % SCHEDULES.length;
      scheduleTimer = SCHEDULES[scheduleIndex].duration;
      io.emit("schoolBell", { phase: SCHEDULES[scheduleIndex], timer: scheduleTimer });
    } else {
      io.emit("timeSync", { phase: SCHEDULES[scheduleIndex], timer: scheduleTimer });
    }
  }, 1000).unref?.();

  setInterval(() => {
    registry.forEachConnection((player, _meta, socketId) => {
      player.money += 500;
      io.to(socketId).emit("statsUpdate", { xp: player.xp, money: player.money });
    });
  }, 20000).unref?.();

  // Flush persistensi berkala — server crash tidak menghapus progression.
  setInterval(() => {
    registry.forEachConnection((player, meta) => {
      void saveGameState(meta.userId, player, meta.classId);
    });
  }, 60000).unref?.();
}

export type GameAttachTarget =
  | HttpServer
  | HttpsServer
  | Http2Server
  | Http2SecureServer;

export function createNusantaraServer(
  httpServer: GameAttachTarget,
  options: { roomRegistry?: NusantaraRoomRegistry; startLoops?: boolean } = {}
): Server {
  const io = new Server(httpServer, {
    path: GAME_SOCKET_PATH,
    cors: { origin: "*" },
    serveClient: false,
  });
  const disposeHandlers = registerHandlers(io, options.roomRegistry ?? new NusantaraRoomRegistry());
  httpServer.once("close", disposeHandlers);
  if (options.startLoops) {
    startWorldLoops(io);
  }
  return io;
}

/**
 * Pasang server game di http.Server SmartCBT (dipanggil sekali dari
 * standalone.ts dan plugin dev Vite). Idempoten.
 */
export function attachNusantaraGame(httpServer: GameAttachTarget): Server {
  if (attached) return attached;
  const io = new Server(httpServer, {
    path: GAME_SOCKET_PATH,
    cors: { origin: "*" },
    serveClient: false,
  });
  registerHandlers(io, registry);
  startWorldLoops(io);
  attached = io;
  console.log(`[nusantara] game socket ready at ${GAME_SOCKET_PATH} (lobi per kelas, in-memory)`);
  return io;
}

/** Status ringkas untuk panel System Health / troubleshooting (staff). */
export function getNusantaraGameStatus() {
  const lobbies = registry.snapshotLobbies();
  return {
    attached: attached !== null,
    playersOnline: registry.onlineCount,
    isolatedRooms: lobbies.length,
    lobbies,
    phase: SCHEDULES[scheduleIndex].name,
    socketPath: GAME_SOCKET_PATH,
  };
}

// GET /api/game/nusantara/appearance — muat kosmetik karakter tersimpan user saat ini.
addRoute("GET", /^\/api\/game\/nusantara\/appearance$/, async (req: AuthenticatedRequest, res) => {
  const user = req.authUser;
  if (!user) {
    return json(res, { error: "Autentikasi diperlukan." }, 401);
  }
  const saved = await loadGameState(user.id);
  const resolved = resolveCosmetics(null, cosmeticsFromSavedRow(saved));
  json(res, {
    ...resolved,
    hasSaved: Boolean(saved),
  });
});

// GET /api/game/nusantara/status — staff-only, ikut dispatcher /api.
addRoute("GET", /^\/api\/game\/nusantara\/status$/, async (req: AuthenticatedRequest, res) => {
  const user = req.authUser;
  const staff =
    user && (user.role === "teacher" || user.role === "admin" || user.role === "super_admin");
  if (!staff) {
    return json(res, { error: "Hanya guru/admin yang dapat melihat status game." }, 403);
  }
  json(res, getNusantaraGameStatus());
});
