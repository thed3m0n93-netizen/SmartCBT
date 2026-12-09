/**
 * SmartCBT — Anti-Cheat Device Alarm Engine
 *
 * Plays a high-salience emergency siren + haptic vibration on the student's
 * device whenever cheating/proctoring violations are detected during an exam.
 *
 * Bypass & resilience techniques for muted / silent profiles:
 *  1. `navigator.audioSession.type = "playback"` (iOS Safari / modern mobile)
 *     routes sound through the Media channel instead of the Ringer/Ambient
 *     channel, so hardware Silent/Mute switches do NOT silence the alarm.
 *  2. Dual-engine output:
 *       - Procedural PCM WAV Blob played via an HTML5 `<audio>` element
 *         (forces OS Media-channel routing & continues playing in the native
 *         decoder even if the student switches tabs or locks focus).
 *       - Web Audio API dual-oscillator siren (`square` + `sawtooth` alternating
 *         1.05 kHz ↔ 1.92 kHz) pushed through a `DynamicsCompressorNode`
 *         maximizer so small laptop/phone speakers stay piercing and clear.
 *  3. Pre-warm / gesture unlock (`unlock()`) called synchronously inside user
 *     interactions ("Mulai Ujian", pointerdown, keydown) so future programmatic
 *     triggers inside `blur` / `visibilitychange` / `fullscreenchange` are
 *     already authorized by browser autoplay policies.
 *  4. Haptic SOS pattern via `navigator.vibrate(...)` so mobile devices still
 *     buzz audibly on the desk even if the hardware Media volume is at 0%.
 *  5. Focus-return retry queue (`retryPending()`) in case a strict browser
 *     pauses audio while a tab is hidden.
 */

const SAMPLE_RATE = 22050;
const SIREN_DURATION_SEC = 1.6;

/**
 * Synthesizes a 16-bit mono PCM WAV siren buffer in memory.
 * Uses dual-tone alternating alarm sweeps (980 Hz ↔ 1860 Hz + 2nd harmonic)
 * near -0.5 dBFS so small speakers project clearly.
 */
export function buildAlarmWavBytes(durationSec = SIREN_DURATION_SEC): Uint8Array {
  const numSamples = Math.max(1, Math.floor(SAMPLE_RATE * durationSec));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF header
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");

  // fmt chunk
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample

  // data chunk
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let phase1 = 0;
  let phase2 = 0;
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    // Fast alternating two-tone European/industrial security siren (every 0.20s)
    const step = Math.floor(t / 0.2) % 2;
    const sweep = Math.sin(2 * Math.PI * 2.5 * t) * 95;
    const f1 = (step === 0 ? 1860 : 1040) + sweep;
    const f2 = f1 * 1.5;

    phase1 += (2 * Math.PI * f1) / SAMPLE_RATE;
    phase2 += (2 * Math.PI * f2) / SAMPLE_RATE;

    // Slight clipping/saturation adds upper harmonics for high audibility
    const raw =
      0.62 * Math.sin(phase1) +
      0.28 * Math.sign(Math.sin(phase1)) +
      0.22 * Math.sin(phase2);

    // Quick 8ms edge fade at buffer boundaries to avoid clicks when looping
    let env = 1;
    const edgeSamples = Math.floor(SAMPLE_RATE * 0.008);
    if (i < edgeSamples) env = i / edgeSamples;
    else if (i > numSamples - edgeSamples) env = (numSamples - i) / edgeSamples;

    const clamped = Math.max(-1, Math.min(1, raw * env * 0.94));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  return new Uint8Array(buffer);
}

/**
 * Forces the browser AudioSession into `"playback"` mode where supported
 * (e.g., Safari on iOS/iPadOS) so hardware Silent/Mute switches are bypassed.
 */
function ensurePlaybackAudioSession(): void {
  if (typeof navigator === "undefined") return;
  try {
    const nav = navigator as Navigator & {
      audioSession?: { type?: string };
    };
    if (nav.audioSession && nav.audioSession.type !== "playback") {
      nav.audioSession.type = "playback";
    }
  } catch {
    /* audioSession API not exposed or read-only on this browser */
  }
}

export type AlarmSeverity = "warn" | "critical";

export class AntiCheatAlarmEngine {
  private ctx: AudioContext | null = null;
  private mediaEl: HTMLAudioElement | null = null;
  private mediaUrl: string | null = null;
  private unlocked = false;
  private active = false;
  private pendingOnFocus = false;

  private activeStopTimer: number | null = null;
  private oscStepTimer: number | null = null;
  private activeOscNodes: OscillatorNode[] = [];
  private activeGainNode: GainNode | null = null;
  private listeners: Set<(playing: boolean) => void> = new Set();

  subscribe(fn: (playing: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify(): void {
    this.listeners.forEach((fn) => {
      try {
        fn(this.active);
      } catch {
        /* ignore subscriber errors */
      }
    });
  }

  get isPlaying(): boolean {
    return this.active;
  }

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    ensurePlaybackAudioSession();
    try {
      if (!this.ctx || this.ctx.state === "closed") {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx({ latencyHint: "interactive" });
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => undefined);
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private ensureMediaElement(): HTMLAudioElement | null {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return null;
    }
    ensurePlaybackAudioSession();
    try {
      if (!this.mediaUrl) {
        const wavBytes = buildAlarmWavBytes();
        const blob = new Blob([wavBytes.buffer as ArrayBuffer], {
          type: "audio/wav",
        });
        this.mediaUrl = URL.createObjectURL(blob);
      }
      if (!this.mediaEl) {
        const el = new Audio(this.mediaUrl);
        el.loop = true;
        el.preload = "auto";
        el.volume = 1.0;
        el.muted = false;
        el.setAttribute("playsinline", "true");
        el.setAttribute("webkit-playsinline", "true");
        this.mediaEl = el;
      }
      return this.mediaEl;
    } catch {
      return null;
    }
  }

  /**
   * Call synchronously inside a user-gesture handler (e.g. clicking "Mulai Ujian",
   * `pointerdown`, `keydown`) to pre-authorize both Web Audio & HTML5 `<audio>`
   * playback before any hidden-tab / blur violation happens later.
   */
  unlock(): void {
    ensurePlaybackAudioSession();
    const actx = this.ensureAudioContext();
    if (actx) {
      try {
        if (actx.state === "suspended") {
          void actx.resume().catch(() => undefined);
        }
        // Play a 1-sample silent buffer to unlock hardware audio output cleanly
        const buf = actx.createBuffer(1, 1, actx.sampleRate);
        const src = actx.createBufferSource();
        src.buffer = buf;
        src.connect(actx.destination);
        src.start(0);
        if (actx.state === "running") {
          this.unlocked = true;
        }
      } catch {
        /* ignore unlock error */
      }
    }

    const media = this.ensureMediaElement();
    if (media && !this.unlocked && !this.active) {
      try {
        media.muted = true;
        const p = media.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            if (!this.active) {
              media.pause();
              media.currentTime = 0;
            }
            media.muted = false;
            media.volume = 1.0;
            this.unlocked = true;
          }).catch(() => {
            media.muted = false;
          });
        }
      } catch {
        media.muted = false;
      }
    }
  }

  /**
   * Immediately sounds the anti-cheat alarm across Media `<audio>`, Web Audio,
   * and Haptic Vibration. Ignores any in-app mute states and attempts to bypass
   * hardware silent switches via Media playback session routing.
   */
  trigger(severity: AlarmSeverity = "warn"): void {
    if (typeof window === "undefined") return;
    ensurePlaybackAudioSession();
    this.stopAudioNodesOnly();

    if (this.activeStopTimer !== null) {
      window.clearTimeout(this.activeStopTimer);
      this.activeStopTimer = null;
    }

    const durationMs = severity === "critical" ? 6000 : 3400;
    this.active = true;
    this.pendingOnFocus = false;
    this.notify();

    let playbackStarted = false;

    // 1. HTML5 <audio> WAV Blob (OS Media Channel — bypasses device Silent switch
    //    and keeps ringing cleanly even while the student switches tabs).
    const media = this.ensureMediaElement();
    if (media) {
      try {
        media.muted = false;
        media.volume = 1.0;
        media.currentTime = 0;
        const playPromise = media.play();
        playbackStarted = true;
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {
            this.pendingOnFocus = true;
          });
        }
      } catch {
        this.pendingOnFocus = true;
      }
    }

    // 2. Web Audio API Dual-Oscillator + DynamicsCompressor maximizer.
    const actx = this.ensureAudioContext();
    if (actx) {
      try {
        if (actx.state === "suspended") {
          void actx.resume().catch(() => {
            this.pendingOnFocus = true;
          });
        }

        const compressor = actx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-18, actx.currentTime);
        compressor.knee.setValueAtTime(12, actx.currentTime);
        compressor.ratio.setValueAtTime(12, actx.currentTime);
        compressor.attack.setValueAtTime(0.002, actx.currentTime);
        compressor.release.setValueAtTime(0.15, actx.currentTime);

        const masterGain = actx.createGain();
        masterGain.gain.setValueAtTime(0.82, actx.currentTime);

        const osc1 = actx.createOscillator();
        const osc2 = actx.createOscillator();
        osc1.type = "square";
        osc2.type = "sawtooth";

        osc1.frequency.setValueAtTime(1860, actx.currentTime);
        osc2.frequency.setValueAtTime(1395, actx.currentTime);

        osc1.connect(compressor);
        osc2.connect(compressor);
        compressor.connect(masterGain);
        masterGain.connect(actx.destination);

        osc1.start();
        osc2.start();
        this.activeOscNodes = [osc1, osc2];
        this.activeGainNode = masterGain;
        playbackStarted = true;

        let high = true;
        this.oscStepTimer = window.setInterval(() => {
          if (!this.ctx || this.ctx.state === "closed") return;
          high = !high;
          const now = this.ctx.currentTime;
          try {
            osc1.frequency.setTargetAtTime(high ? 1860 : 1040, now, 0.015);
            osc2.frequency.setTargetAtTime(high ? 1395 : 780, now, 0.015);
          } catch {
            /* ignore stopped oscillator */
          }
        }, 200);
      } catch {
        if (!playbackStarted) this.pendingOnFocus = true;
      }
    }

    // 3. Haptic / Vibration SOS Alert (alerts even if hardware Media volume = 0%)
    this.triggerVibration(severity);

    this.activeStopTimer = window.setTimeout(() => {
      this.stop();
    }, durationMs);
  }

  /**
   * If a browser blocked/paused audio while the tab was hidden during a
   * cheat event, immediately replay the siren the moment focus returns.
   */
  retryPending(): void {
    if (!this.pendingOnFocus) return;
    this.pendingOnFocus = false;
    this.unlock();
    this.trigger("warn");
  }

  private triggerVibration(severity: AlarmSeverity): void {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
      return;
    }
    try {
      const pattern =
        severity === "critical"
          ? [400, 90, 400, 90, 650, 120, 400, 90, 400, 90, 650]
          : [320, 90, 320, 90, 520, 90, 320];
      navigator.vibrate(pattern);
    } catch {
      /* ignore vibration failure */
    }
  }

  private stopAudioNodesOnly(): void {
    if (this.oscStepTimer !== null && typeof window !== "undefined") {
      window.clearInterval(this.oscStepTimer);
      this.oscStepTimer = null;
    }
    for (const osc of this.activeOscNodes) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.activeOscNodes = [];
    if (this.activeGainNode) {
      try {
        this.activeGainNode.disconnect();
      } catch {
        /* ignore */
      }
      this.activeGainNode = null;
    }
  }

  stop(): void {
    if (this.activeStopTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(this.activeStopTimer);
      this.activeStopTimer = null;
    }
    this.stopAudioNodesOnly();
    if (this.mediaEl) {
      try {
        this.mediaEl.pause();
        this.mediaEl.currentTime = 0;
      } catch {
        /* ignore */
      }
    }
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(0);
      } catch {
        /* ignore */
      }
    }
    if (this.active) {
      this.active = false;
      this.notify();
    }
  }

  dispose(): void {
    this.stop();
    this.pendingOnFocus = false;
    if (this.mediaUrl && typeof URL !== "undefined") {
      try {
        URL.revokeObjectURL(this.mediaUrl);
      } catch {
        /* ignore */
      }
      this.mediaUrl = null;
    }
    this.mediaEl = null;
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}

export const antiCheatAlarm = new AntiCheatAlarmEngine();
