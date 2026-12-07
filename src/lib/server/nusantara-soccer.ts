import { SOCCER_BOUNDS } from "../../game/nusantara/schoolMap.js";
import type { SoccerMatchSnapshot, SoccerTeam } from "../../game/nusantara/types.js";

interface InternalSoccerMatch {
  ball: {
    wx: number;
    wy: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    lastTouchId: string | null;
    lastTouchName: string | null;
    lastTouchTeam: "red" | "blue" | null;
  };
  scoreRed: number;
  scoreBlue: number;
  timeLeft: number;
  phase: "live" | "goal_pause";
  goalPauseTimer: number;
  goalBanner: string | null;
  teams: Record<string, "red" | "blue">;
  idleBroadcasted: boolean;
}

export interface SoccerPlayerPhysicsInput {
  id: string;
  name: string;
  wx: number;
  wy: number;
  dir: "n" | "s" | "e" | "w";
  moving: boolean;
  sprinting: boolean;
}

export interface SoccerStepResult {
  dirty: boolean;
  goal?: {
    scoringTeam: "red" | "blue";
    scorerId: string | null;
    scorerName: string | null;
    scoreRed: number;
    scoreBlue: number;
    banner: string;
  };
  matchEnded?: {
    scoreRed: number;
    scoreBlue: number;
    winnerTeam: "red" | "blue" | "draw";
  };
  snapshot: SoccerMatchSnapshot;
}

export class NusantaraSoccerManager {
  private matches = new Map<string, InternalSoccerMatch>();

  private ensureRoom(room: string): InternalSoccerMatch {
    let m = this.matches.get(room);
    if (!m) {
      m = {
        ball: {
          wx: SOCCER_BOUNDS.centerX,
          wy: SOCCER_BOUNDS.centerY,
          z: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          lastTouchId: null,
          lastTouchName: null,
          lastTouchTeam: null,
        },
        scoreRed: 0,
        scoreBlue: 0,
        timeLeft: 90,
        phase: "live",
        goalPauseTimer: 0,
        goalBanner: null,
        teams: {},
        idleBroadcasted: true,
      };
      this.matches.set(room, m);
    }
    return m;
  }

  snapshotRoom(room: string): SoccerMatchSnapshot {
    const m = this.ensureRoom(room);
    return {
      ball: {
        wx: Number(m.ball.wx.toFixed(3)),
        wy: Number(m.ball.wy.toFixed(3)),
        z: Number(m.ball.z.toFixed(3)),
        vx: Number(m.ball.vx.toFixed(2)),
        vy: Number(m.ball.vy.toFixed(2)),
        vz: Number(m.ball.vz.toFixed(2)),
        lastTouchName: m.ball.lastTouchName,
        lastTouchTeam: m.ball.lastTouchTeam,
      },
      scoreRed: m.scoreRed,
      scoreBlue: m.scoreBlue,
      timeLeft: m.timeLeft,
      phase: m.phase,
      goalBanner: m.goalBanner,
      teams: { ...m.teams },
    };
  }

  joinTeam(room: string, socketId: string, team: SoccerTeam): SoccerMatchSnapshot {
    const m = this.ensureRoom(room);
    if (team === "spectate") {
      delete m.teams[socketId];
    } else {
      m.teams[socketId] = team;
    }
    m.idleBroadcasted = false;
    return this.snapshotRoom(room);
  }

  removePlayer(room: string, socketId: string): boolean {
    const m = this.matches.get(room);
    if (!m || !m.teams[socketId]) return false;
    delete m.teams[socketId];
    return true;
  }

  resetBallToCenter(room: string): SoccerMatchSnapshot {
    const m = this.ensureRoom(room);
    m.ball.wx = SOCCER_BOUNDS.centerX;
    m.ball.wy = SOCCER_BOUNDS.centerY;
    m.ball.z = 0.35;
    m.ball.vx = 0;
    m.ball.vy = 0;
    m.ball.vz = 0;
    m.phase = "live";
    m.goalBanner = null;
    m.idleBroadcasted = false;
    return this.snapshotRoom(room);
  }

  kickBall(
    room: string,
    player: SoccerPlayerPhysicsInput,
    dirWx?: number,
    dirWy?: number,
    power = 10.5
  ): { ok: boolean; error?: string; snapshot: SoccerMatchSnapshot } {
    const m = this.ensureRoom(room);
    if (m.phase === "goal_pause") {
      return { ok: false, error: "Tunggu sejenak setelah gol tercipta!", snapshot: this.snapshotRoom(room) };
    }

    const dist = Math.hypot(m.ball.wx - player.wx, m.ball.wy - player.wy);
    if (dist > 2.35) {
      return {
        ok: false,
        error: "Dekati bola terlebih dahulu untuk menendang!",
        snapshot: this.snapshotRoom(room),
      };
    }

    let vx = Number(dirWx);
    let vy = Number(dirWy);
    if (!Number.isFinite(vx) || !Number.isFinite(vy) || Math.hypot(vx, vy) < 0.01) {
      // Fallback: kick away from player toward ball or facing direction
      const bx = m.ball.wx - player.wx;
      const by = m.ball.wy - player.wy;
      if (Math.hypot(bx, by) > 0.1) {
        vx = bx;
        vy = by;
      } else {
        vx = player.dir === "e" ? 1 : player.dir === "w" ? -1 : 0;
        vy = player.dir === "s" ? 1 : player.dir === "n" ? -1 : 0;
      }
    }

    const len = Math.max(0.001, Math.hypot(vx, vy));
    const clampedPower = Math.max(6.5, Math.min(13.5, Number(power) || 10.5));
    m.ball.vx = (vx / len) * clampedPower;
    m.ball.vy = (vy / len) * clampedPower;
    m.ball.vz = Math.max(m.ball.vz, 2.8 + (clampedPower - 6.5) * 0.25);
    m.ball.lastTouchId = player.id;
    m.ball.lastTouchName = player.name;
    m.ball.lastTouchTeam = m.teams[player.id] ?? null;
    m.idleBroadcasted = false;

    return { ok: true, snapshot: this.snapshotRoom(room) };
  }

  stepRoom(
    room: string,
    players: SoccerPlayerPhysicsInput[],
    dt: number,
    decrementClock: boolean
  ): SoccerStepResult {
    const m = this.ensureRoom(room);
    let dirty = false;
    let goal: SoccerStepResult["goal"];
    let matchEnded: SoccerStepResult["matchEnded"];

    if (m.phase === "goal_pause") {
      dirty = true;
      m.goalPauseTimer -= dt;
      if (m.goalPauseTimer <= 0) {
        this.resetBallToCenter(room);
      }
    } else {
      // Auto-dribble collision when players run into the ball
      if (m.ball.z < 0.75) {
        for (const p of players) {
          const dx = m.ball.wx - p.wx;
          const dy = m.ball.wy - p.wy;
          const dist = Math.hypot(dx, dy);
          if (dist < 0.62) {
            let pushX = dx;
            let pushY = dy;
            if (dist < 0.05) {
              pushX = p.dir === "e" ? 1 : p.dir === "w" ? -1 : 0;
              pushY = p.dir === "s" ? 1 : p.dir === "n" ? -1 : 0;
            }
            const len = Math.max(0.001, Math.hypot(pushX, pushY));
            const dribbleSpd = p.sprinting ? 7.2 : 4.8;
            m.ball.vx = (pushX / len) * dribbleSpd;
            m.ball.vy = (pushY / len) * dribbleSpd;
            m.ball.wx = p.wx + (pushX / len) * 0.64;
            m.ball.wy = p.wy + (pushY / len) * 0.64;
            m.ball.lastTouchId = p.id;
            m.ball.lastTouchName = p.name;
            m.ball.lastTouchTeam = m.teams[p.id] ?? null;
            m.idleBroadcasted = false;
            dirty = true;
          }
        }
      }

      const moving =
        Math.abs(m.ball.vx) > 0.03 ||
        Math.abs(m.ball.vy) > 0.03 ||
        m.ball.z > 0.01 ||
        Math.abs(m.ball.vz) > 0.03;

      if (moving) {
        dirty = true;
        m.idleBroadcasted = false;

        m.ball.wx += m.ball.vx * dt;
        m.ball.wy += m.ball.vy * dt;
        m.ball.z += m.ball.vz * dt;
        m.ball.vz -= 16 * dt;

        if (m.ball.z <= 0) {
          m.ball.z = 0;
          if (Math.abs(m.ball.vz) > 0.85) {
            m.ball.vz = Math.abs(m.ball.vz) * 0.52;
          } else {
            m.ball.vz = 0;
          }
        }

        const damp = Math.pow(0.24, dt);
        m.ball.vx *= damp;
        m.ball.vy *= damp;
        if (Math.hypot(m.ball.vx, m.ball.vy) < 0.06) {
          m.ball.vx = 0;
          m.ball.vy = 0;
        }

        // Sideline bounds
        if (m.ball.wx < SOCCER_BOUNDS.minX) {
          m.ball.wx = SOCCER_BOUNDS.minX;
          m.ball.vx = Math.abs(m.ball.vx) * 0.72;
        } else if (m.ball.wx > SOCCER_BOUNDS.maxX) {
          m.ball.wx = SOCCER_BOUNDS.maxX;
          m.ball.vx = -Math.abs(m.ball.vx) * 0.72;
        }

        // North Goal Mouth Check (Blue attacks North Goal at minY)
        const inGoalX =
          m.ball.wx >= SOCCER_BOUNDS.goalMinX && m.ball.wx <= SOCCER_BOUNDS.goalMaxX;

        if (m.ball.wy <= SOCCER_BOUNDS.minY) {
          if (inGoalX && m.ball.z <= 1.5) {
            m.scoreBlue += 1;
            m.phase = "goal_pause";
            m.goalPauseTimer = 2.4;
            m.ball.vx = 0;
            m.ball.vy = 0;
            m.ball.wy = SOCCER_BOUNDS.minY - 0.35;
            const scorerText = m.ball.lastTouchName ? ` (${m.ball.lastTouchName})` : "";
            m.goalBanner = `GOOOL TIM BIRU!${scorerText}`;
            goal = {
              scoringTeam: "blue",
              scorerId: m.ball.lastTouchId,
              scorerName: m.ball.lastTouchName,
              scoreRed: m.scoreRed,
              scoreBlue: m.scoreBlue,
              banner: m.goalBanner,
            };
          } else {
            m.ball.wy = SOCCER_BOUNDS.minY;
            m.ball.vy = Math.abs(m.ball.vy) * 0.72;
          }
        } else if (m.ball.wy >= SOCCER_BOUNDS.maxY) {
          // South Goal Mouth Check (Red attacks South Goal at maxY)
          if (inGoalX && m.ball.z <= 1.5) {
            m.scoreRed += 1;
            m.phase = "goal_pause";
            m.goalPauseTimer = 2.4;
            m.ball.vx = 0;
            m.ball.vy = 0;
            m.ball.wy = SOCCER_BOUNDS.maxY + 0.35;
            const scorerText = m.ball.lastTouchName ? ` (${m.ball.lastTouchName})` : "";
            m.goalBanner = `GOOOL TIM MERAH!${scorerText}`;
            goal = {
              scoringTeam: "red",
              scorerId: m.ball.lastTouchId,
              scorerName: m.ball.lastTouchName,
              scoreRed: m.scoreRed,
              scoreBlue: m.scoreBlue,
              banner: m.goalBanner,
            };
          } else {
            m.ball.wy = SOCCER_BOUNDS.maxY;
            m.ball.vy = -Math.abs(m.ball.vy) * 0.72;
          }
        }
      } else if (!m.idleBroadcasted) {
        m.idleBroadcasted = true;
        dirty = true;
      }
    }

    if (decrementClock && Object.keys(m.teams).length > 0) {
      dirty = true;
      m.timeLeft -= 1;
      if (m.timeLeft <= 0) {
        const winnerTeam =
          m.scoreRed > m.scoreBlue ? "red" : m.scoreBlue > m.scoreRed ? "blue" : "draw";
        matchEnded = {
          scoreRed: m.scoreRed,
          scoreBlue: m.scoreBlue,
          winnerTeam,
        };
        m.scoreRed = 0;
        m.scoreBlue = 0;
        m.timeLeft = 90;
        this.resetBallToCenter(room);
      }
    }

    return {
      dirty,
      goal,
      matchEnded,
      snapshot: this.snapshotRoom(room),
    };
  }
}
