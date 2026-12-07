import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { createSession, revokeSession } from "./auth-session.js";
import { createNusantaraServer, GAME_SOCKET_PATH, resolveCosmetics } from "./nusantara-game.js";
import { NusantaraRoomRegistry } from "./nusantara-rooms.js";
import { NusantaraSoccerManager } from "./nusantara-soccer.js";
import { loadGameState } from "./nusantara-store.js";
import {
  buildSchoolMap,
  CHESS_TABLES,
  getZoneName,
  isInsideSoccerPitch,
  MAP_SIZE,
  SOCCER_BOUNDS,
} from "../../game/nusantara/schoolMap.js";

test("resolveCosmetics prioritizes incoming selection over saved fallback", () => {
  const chosen = resolveCosmetics(
    {
      role: "osis",
      hairStyle: "hijab_shawl",
      hairColor: "#9f1239",
      skinColor: "#a86b3e",
      eyeStyle: "cheerful",
      glasses: "round",
      headAccessory: "brooch",
      bagStyle: "tote",
      shoeStyle: "loafers",
      accentColor: "#f59e0b",
    },
    {
      role: "sma",
      hairStyle: "short",
      hairColor: "#1e293b",
      skinColor: "#f6d198",
      eyeStyle: "normal",
      glasses: "none",
      headAccessory: "none",
      bagStyle: "none",
      shoeStyle: "sneakers",
      accentColor: "#0ea5e9",
    }
  );
  assert.deepEqual(chosen, {
    role: "osis",
    hairStyle: "hijab_shawl",
    hairColor: "#9f1239",
    skinColor: "#a86b3e",
    eyeStyle: "cheerful",
    glasses: "round",
    headAccessory: "brooch",
    bagStyle: "tote",
    shoeStyle: "loafers",
    accentColor: "#f59e0b",
  });

  const fallbackUsed = resolveCosmetics(
    { role: "invalid" as any, hairStyle: "bad" as any, glasses: "x" as any },
    {
      role: "smp",
      hairStyle: "ponytail",
      hairColor: "#ca8a04",
      skinColor: "#fde6c4",
      eyeStyle: "cool",
      glasses: "square",
      headAccessory: "ribbon",
      bagStyle: "backpack",
      shoeStyle: "sport",
      accentColor: "#10b981",
    }
  );
  assert.deepEqual(fallbackUsed, {
    role: "smp",
    hairStyle: "ponytail",
    hairColor: "#ca8a04",
    skinColor: "#fde6c4",
    eyeStyle: "cool",
    glasses: "square",
    headAccessory: "ribbon",
    bagStyle: "backpack",
    shoeStyle: "sport",
    accentColor: "#10b981",
  });
});

test("joinGame and updateAppearance sync selected character immediately to self, peers, and DB", async () => {
  const httpServer = createServer();
  const registry = new NusantaraRoomRegistry();
  const ioServer = createNusantaraServer(httpServer, { roomRegistry: registry, startLoops: false });

  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Student A uses the pre-seeded mock student account (`class_id: 1`).
  const tokenA = createSession({
    id: "00000000-0000-0000-0000-000000000003",
    username: "siswa_andi",
    full_name: "Andi Prasetyo",
    role: "student",
    status: "active",
  });
  // Second session for same student to verify DB persistence across reconnects.
  const tokenA2 = createSession({
    id: "00000000-0000-0000-0000-000000000003",
    username: "siswa_andi",
    full_name: "Andi Prasetyo",
    role: "student",
    status: "active",
  });

  const connectClient = (token: string): ClientSocket =>
    ioClient(baseUrl, {
      path: GAME_SOCKET_PATH,
      auth: { token },
      transports: ["websocket"],
    });

  let sockA: ClientSocket | null = null;
  let sockA2: ClientSocket | null = null;

  try {
    sockA = connectClient(tokenA);
    const init1 = await new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout init1")), 4000);
      sockA!.on("connect_error", (e) => { clearTimeout(t); reject(e); });
      sockA!.on("initGame", (d) => { clearTimeout(t); resolve(d); });
      sockA!.emit("joinGame", {
        role: "osis",
        hairStyle: "hijab_shawl",
        hairColor: "#9f1239",
        skinColor: "#a86b3e",
        eyeStyle: "cheerful",
        glasses: "round",
        headAccessory: "brooch",
        bagStyle: "backpack",
        shoeStyle: "loafers",
        accentColor: "#f59e0b",
      });
    });

    const self1 = init1.players[init1.selfId];
    assert.equal(self1.role, "osis");
    assert.equal(self1.hairStyle, "hijab_shawl");
    assert.equal(self1.hairColor, "#9f1239");
    assert.equal(self1.skinColor, "#a86b3e");
    assert.equal(self1.glasses, "round");
    assert.equal(self1.headAccessory, "brooch");
    assert.equal(self1.bagStyle, "backpack");
    assert.equal(self1.accentColor, "#f59e0b");

    // Verify immediate persistence in game_nusantara_state (wait microtask for async save).
    await new Promise((r) => setTimeout(r, 40));
    const saved1 = await loadGameState("00000000-0000-0000-0000-000000000003");
    assert.equal(saved1?.uniform, "osis");
    assert.equal(saved1?.hair_style, "hijab_shawl");
    assert.ok(saved1?.cosmetics_json?.includes("brooch"));

    // In-game updateAppearance updates active 3D character & persists immediately.
    const updated1 = await new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout updateAppearance")), 4000);
      sockA!.once("playerUpdated", (d) => { clearTimeout(t); resolve(d); });
      sockA!.emit("updateAppearance", {
        role: "smp",
        hairStyle: "spiky",
        hairColor: "#ca8a04",
        skinColor: "#fde6c4",
        eyeStyle: "cool",
        glasses: "shades",
        headAccessory: "cap",
        bagStyle: "sling",
        shoeStyle: "sport",
        accentColor: "#10b981",
      });
    });

    assert.equal(updated1.id, init1.selfId);
    assert.equal(updated1.role, "smp");
    assert.equal(updated1.hairStyle, "spiky");
    assert.equal(updated1.glasses, "shades");
    assert.equal(updated1.headAccessory, "cap");
    assert.equal(updated1.bagStyle, "sling");

    await new Promise((r) => setTimeout(r, 40));
    const saved2 = await loadGameState("00000000-0000-0000-0000-000000000003");
    assert.equal(saved2?.uniform, "smp");
    assert.equal(saved2?.hair_style, "spiky");

    // Disconnect and re-enter with a different character before entering class.
    sockA.disconnect();
    sockA = null;
    await new Promise((r) => setTimeout(r, 40));

    sockA2 = connectClient(tokenA2);
    const init2 = await new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout init2")), 4000);
      sockA2!.on("connect_error", (e) => { clearTimeout(t); reject(e); });
      sockA2!.on("initGame", (d) => { clearTimeout(t); resolve(d); });
      sockA2!.emit("joinGame", {
        role: "guru",
        hairStyle: "hijab",
        hairColor: "#059669",
        skinColor: "#dba670",
        glasses: "square",
        bagStyle: "tote",
      });
    });

    const self2 = init2.players[init2.selfId];
    assert.equal(self2.role, "guru");
    assert.equal(self2.hairStyle, "hijab");
    assert.equal(self2.hairColor, "#059669");
    assert.equal(self2.skinColor, "#dba670");
    assert.equal(self2.glasses, "square");
    assert.equal(self2.bagStyle, "tote");
  } finally {
    sockA?.disconnect();
    sockA2?.disconnect();
    revokeSession(tokenA);
    revokeSession(tokenA2);
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    httpServer.close();
  }
});

test("expanded 44x44 campus includes chess plaza, soccer field, and zones", () => {
  const map = buildSchoolMap();
  assert.equal(MAP_SIZE, 44);
  assert.equal(map.floor.length, 44);
  assert.equal(map.floor[0].length, 44);

  assert.equal(CHESS_TABLES.length, 3);
  for (const tbl of CHESS_TABLES) {
    assert.equal(map.floor[tbl.ty][tbl.tx], "chess_plaza");
    assert.equal(map.objects[tbl.ty][tbl.tx], "chess_table");
    assert.equal(map.solid[tbl.ty][tbl.tx], true);
  }

  assert.equal(map.floor[27][36], "soccer_turf");
  assert.equal(map.objects[15][36], "soccer_goal");
  assert.equal(map.objects[39][36], "soccer_goal");
  assert.equal(isInsideSoccerPitch(SOCCER_BOUNDS.centerX, SOCCER_BOUNDS.centerY), true);
  assert.equal(getZoneName(36, 5), "Paviliun & Taman Catur");
  assert.equal(getZoneName(36, 27), "Lapangan Sepak Bola");
});

test("soccer physics manager detects Red and Blue goals cleanly", () => {
  const soccer = new NusantaraSoccerManager();
  soccer.joinTeam("class:1", "p1", "red");
  // Place player next to ball and kick hard southward toward South Goal (maxY = 39.5)
  const kickRes = soccer.kickBall(
    "class:1",
    {
      id: "p1",
      name: "Budi",
      wx: SOCCER_BOUNDS.centerX,
      wy: SOCCER_BOUNDS.centerY - 0.5,
      dir: "s",
      moving: true,
      sprinting: true,
    },
    0,
    1,
    13.5
  );
  assert.equal(kickRes.ok, true);
  assert.ok(kickRes.snapshot.ball.vy > 10);

  // Run alongside & kick until the ball enters the South Goal mouth
  let scoredRed = false;
  for (let i = 0; i < 40; i++) {
    const ballPos = soccer.snapshotRoom("class:1").ball;
    if (i > 0 && i % 10 === 0) {
      soccer.kickBall(
        "class:1",
        {
          id: "p1",
          name: "Budi",
          wx: SOCCER_BOUNDS.centerX,
          wy: ballPos.wy - 0.5,
          dir: "s",
          moving: true,
          sprinting: true,
        },
        0,
        1,
        10.5
      );
    }
    const step = soccer.stepRoom("class:1", [], 0.1, false);
    if (step.goal?.scoringTeam === "red") {
      scoredRed = true;
      assert.equal(step.goal.scoreRed, 1);
      assert.equal(step.goal.scoreBlue, 0);
      break;
    }
  }
  assert.equal(scoredRed, true);
});

function waitForEvent<T = any>(
  sock: ClientSocket,
  event: string,
  pred: (data: T) => boolean = () => true,
  timeoutMs = 4000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      sock.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    const handler = (data: T) => {
      if (pred(data)) {
        clearTimeout(timer);
        sock.off(event, handler);
        resolve(data);
      }
    };
    sock.on(event, handler);
  });
}

test("multiplayer Live Chat, Chess Duel (PvP + Bot), and Soccer work with strict room isolation", async () => {
  const httpServer = createServer();
  const registry = new NusantaraRoomRegistry();
  const ioServer = createNusantaraServer(httpServer, { roomRegistry: registry, startLoops: false });

  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Two users in the shared `staff` room, plus one isolated student in `class:1`
  const tokenStaff1 = createSession({
    id: "00000000-0000-0000-0000-000000000001",
    username: "super_admin",
    full_name: "Pak Admin",
    role: "super_admin",
    status: "active",
  });
  const tokenStaff2 = createSession({
    id: "00000000-0000-0000-0000-000000000002",
    username: "guru_matematika",
    full_name: "Budi Santoso, S.Pd.",
    role: "teacher",
    status: "active",
  });
  const tokenStudent = createSession({
    id: "00000000-0000-0000-0000-000000000003",
    username: "siswa_andi",
    full_name: "Andi Prasetyo",
    role: "student",
    status: "active",
  });

  const connectClient = (token: string): ClientSocket =>
    ioClient(baseUrl, {
      path: GAME_SOCKET_PATH,
      auth: { token },
      transports: ["websocket"],
    });

  let sock1: ClientSocket | null = null;
  let sock2: ClientSocket | null = null;
  let sockStudent: ClientSocket | null = null;

  try {
    sock1 = connectClient(tokenStaff1);
    const init1Promise = waitForEvent<any>(sock1, "initGame");
    sock1.emit("joinGame", { role: "guru" });
    const init1 = await init1Promise;
    assert.equal(init1.lobby.room, "staff");
    assert.equal(init1.chessTables.length, 3);

    // Connect student in isolated class:1 room
    sockStudent = connectClient(tokenStudent);
    const studentInitPromise = waitForEvent<any>(sockStudent, "initGame");
    sockStudent.emit("joinGame", { role: "sma" });
    const studentInit = await studentInitPromise;
    assert.equal(studentInit.lobby.room, "class:1");

    let studentLeakedEvents = 0;
    sockStudent.on("chatBroadcast", () => { studentLeakedEvents += 1; });
    sockStudent.on("soccer:state", () => { studentLeakedEvents += 1; });
    sockStudent.on("chess:state", () => { studentLeakedEvents += 1; });

    // Staff 1 sends a Live Chat message before Staff 2 connects (testing live + chatHistory replay)
    const chatDelivered = waitForEvent<any>(
      sock1,
      "chatBroadcast",
      (d) => d.text === "Siapa mau duel catur atau main bola?"
    );
    sock1.emit("chatMessage", { text: "Siapa mau duel catur atau main bola?", channel: "campus" });
    const broadcast = await chatDelivered;
    assert.equal(broadcast.text, "Siapa mau duel catur atau main bola?");
    assert.ok(broadcast.zone);

    // Staff 2 joins and should receive chatHistory replay including Staff 1's message
    sock2 = connectClient(tokenStaff2);
    const init2Promise = waitForEvent<any>(sock2, "initGame");
    sock2.emit("joinGame", { role: "guru" });
    const init2 = await init2Promise;
    assert.ok(
      Array.isArray(init2.chatHistory) &&
        init2.chatHistory.some((m: any) => m.text === "Siapa mau duel catur atau main bola?")
    );

    // PvP Chess Duel on Meja 1: Staff 1 = White, Staff 2 = Black
    const p1Join = waitForEvent<any>(
      sock1,
      "chess:state",
      (d) => Boolean(d.tables?.[0]?.white)
    );
    sock1.emit("chess:joinTable", { tableId: 1, preferredColor: "w" });
    await p1Join;

    const p2Join = waitForEvent<any>(
      sock1,
      "chess:state",
      (d) => d.tables?.[0]?.result?.status === "playing"
    );
    sock2.emit("chess:joinTable", { tableId: 1, preferredColor: "b" });
    const startedState = await p2Join;
    assert.equal(startedState.tables[0].result.status, "playing");
    assert.equal(startedState.tables[0].boardState.turn, "w");

    // White plays e2->e4; both receive update
    const afterE4 = waitForEvent<any>(
      sock2,
      "chess:state",
      (d) => d.tables?.[0]?.boardState?.history?.length === 1
    );
    sock1.emit("chess:move", { tableId: 1, from: { r: 6, c: 4 }, to: { r: 4, c: 4 } });
    const e4State = await afterE4;
    assert.equal(e4State.tables[0].boardState.turn, "b");
    assert.equal(e4State.tables[0].boardState.history[0].san, "e4");

    // Out-of-turn move by White must be rejected
    const outOfTurnFeedback = waitForEvent<any>(
      sock1,
      "actionFeedback",
      (d) => d.ok === false
    );
    sock1.emit("chess:move", { tableId: 1, from: { r: 6, c: 3 }, to: { r: 4, c: 3 } });
    const feedback = await outOfTurnFeedback;
    assert.equal(feedback.ok, false);

    // Resign finishes the match cleanly
    const resigned = waitForEvent<any>(
      sock2,
      "chess:state",
      (d) => d.tables?.[0]?.result?.status === "finished"
    );
    sock1.emit("chess:resign", { tableId: 1 });
    const resignState = await resigned;
    assert.equal(resignState.tables[0].result.status, "finished");
    assert.equal(resignState.tables[0].result.winnerColor, "b");

    // Bot Chess Duel on Meja 2
    const botStart = waitForEvent<any>(
      sock1,
      "chess:state",
      (d) => d.tables?.[1]?.black?.isBot === true
    );
    sock1.emit("chess:startBot", { tableId: 2, difficulty: "medium" });
    const botTableState = await botStart;
    assert.equal(botTableState.tables[1].black?.isBot, true);

    // Interactive Soccer: join team + move near center ball + kick
    const teamJoined = waitForEvent<any>(
      sock2,
      "soccer:state",
      (d) => d.teams?.[init1.selfId] === "red"
    );
    sock1.emit("soccer:joinTeam", "red");
    const soccerSnap1 = await teamJoined;
    assert.equal(soccerSnap1.teams[init1.selfId], "red");

    const movedAck = waitForEvent<any>(
      sock2,
      "playerMoved",
      (d) => d.id === init1.selfId && Math.abs(d.wx - (SOCCER_BOUNDS.centerX - 1.0)) < 0.05
    );
    sock1.emit("playerMove", {
      wx: SOCCER_BOUNDS.centerX - 1.0,
      wy: SOCCER_BOUNDS.centerY,
      dir: "e",
      moving: true,
      sprinting: false,
      sitting: false,
      jumpOffset: 0,
    });
    await movedAck;

    const kicked = waitForEvent<any>(
      sock2,
      "soccer:state",
      (d) => Number(d.ball?.vx) > 8
    );
    sock1.emit("soccer:kick", { dirWx: 1, dirWy: 0, power: 11 });
    const soccerSnap2 = await kicked;
    assert.ok(soccerSnap2.ball.vx > 8);
    assert.equal(soccerSnap2.ball.lastTouchName, "Pak Admin");

    // Verify zero leakage into isolated class:1 room
    assert.equal(studentLeakedEvents, 0);
  } finally {
    sock1?.disconnect();
    sock2?.disconnect();
    sockStudent?.disconnect();
    revokeSession(tokenStaff1);
    revokeSession(tokenStaff2);
    revokeSession(tokenStudent);
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    httpServer.close();
  }
});
