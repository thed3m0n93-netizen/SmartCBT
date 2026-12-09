import test from "node:test";
import assert from "node:assert/strict";
import { AntiCheatAlarmEngine, buildAlarmWavBytes } from "./anticheat-alarm.js";

test("buildAlarmWavBytes generates a valid 16-bit mono PCM WAV siren buffer", () => {
  const wav = buildAlarmWavBytes(0.5);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

  const magic = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
  const wave = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
  const fmt = String.fromCharCode(wav[12], wav[13], wav[14], wav[15]);
  const data = String.fromCharCode(wav[36], wav[37], wav[38], wav[39]);

  assert.equal(magic, "RIFF");
  assert.equal(wave, "WAVE");
  assert.equal(fmt, "fmt ");
  assert.equal(data, "data");

  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataSize = view.getUint32(40, true);

  assert.equal(channels, 1);
  assert.equal(sampleRate, 22050);
  assert.equal(bitsPerSample, 16);
  assert.equal(wav.byteLength, 44 + dataSize);

  // Confirm waveform contains strong audible amplitude (near full scale)
  let peak = 0;
  for (let offset = 44; offset + 1 < wav.byteLength; offset += 2) {
    const sample = Math.abs(view.getInt16(offset, true));
    if (sample > peak) peak = sample;
  }
  assert.ok(peak > 25000, `expected high-amplitude siren peak, got ${peak}`);
});

test("AntiCheatAlarmEngine safely handles unlock, trigger, stop, and dispose in headless environments", () => {
  const engine = new AntiCheatAlarmEngine();
  const states: boolean[] = [];
  const unsub = engine.subscribe((playing) => states.push(playing));

  engine.unlock();
  engine.trigger("warn");
  engine.trigger("critical");
  engine.stop();
  engine.dispose();
  unsub();

  assert.equal(engine.isPlaying, false);
  assert.ok(Array.isArray(states));
});
