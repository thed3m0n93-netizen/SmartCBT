import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { createSession, revokeSession } from "./auth-session.js";
import { createNusantaraServer, GAME_SOCKET_PATH, resolveCosmetics } from "./nusantara-game.js";
import { NusantaraRoomRegistry } from "./nusantara-rooms.js";
import { loadGameState } from "./nusantara-store.js";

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
