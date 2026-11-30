import test from 'node:test';
import assert from 'node:assert/strict';
import {
  directionToYaw,
  getCameraAzimuth,
  lerpAngle,
  normalizeQuarterTurns,
  screenInputToWorldDelta,
  worldDeltaToDirection,
} from './isoMath.js';

test('normalizeQuarterTurns wraps negative and >3 indices cleanly', () => {
  assert.equal(normalizeQuarterTurns(0), 0);
  assert.equal(normalizeQuarterTurns(4), 0);
  assert.equal(normalizeQuarterTurns(-1), 3);
  assert.equal(normalizeQuarterTurns(5), 1);
});

test('screenInputToWorldDelta preserves classic isometric screen mapping at quarterTurns=0', () => {
  // Up (W): screenDy = -1 -> (-1, -1) in world XZ
  const up = screenInputToWorldDelta(0, -1, 0);
  assert.ok(Math.abs(up.wx - -1) < 1e-6);
  assert.ok(Math.abs(up.wy - -1) < 1e-6);

  // Right (D): screenDx = +1 -> (+1, -1) in world XZ
  const right = screenInputToWorldDelta(1, 0, 0);
  assert.ok(Math.abs(right.wx - 1) < 1e-6);
  assert.ok(Math.abs(right.wy - -1) < 1e-6);
});

test('screenInputToWorldDelta rotates screen axes cleanly by 90 degrees per quarterTurn', () => {
  const up0 = screenInputToWorldDelta(0, -1, 0);
  const up1 = screenInputToWorldDelta(0, -1, 1);
  const up2 = screenInputToWorldDelta(0, -1, 2);
  const up3 = screenInputToWorldDelta(0, -1, 3);

  // Quarter turn 1 has azimuth 135 deg (+X, -Z camera), so UP looks toward (-X, +Z)
  assert.ok(up1.wx < -0.5 && up1.wy > 0.5);
  // Quarter turn 2 is 180 deg opposite quarter turn 0
  assert.ok(Math.abs(up2.wx + up0.wx) < 1e-6);
  assert.ok(Math.abs(up2.wy + up0.wy) < 1e-6);
  // Quarter turn 3 is opposite quarter turn 1
  assert.ok(Math.abs(up3.wx + up1.wx) < 1e-6);
  assert.ok(Math.abs(up3.wy + up1.wy) < 1e-6);

  assert.ok(Math.abs(getCameraAzimuth(1) - getCameraAzimuth(0) - Math.PI / 2) < 1e-6);
});

test('worldDeltaToDirection, directionToYaw, and lerpAngle wrap shortest arc', () => {
  assert.equal(worldDeltaToDirection(1, 0), 'e');
  assert.equal(worldDeltaToDirection(-1, 0), 'w');
  assert.equal(worldDeltaToDirection(0, 1), 's');
  assert.equal(worldDeltaToDirection(0, -1), 'n');

  assert.equal(directionToYaw('s'), 0);
  assert.equal(directionToYaw('e'), Math.PI / 2);
  assert.equal(directionToYaw('w'), -Math.PI / 2);

  // Lerp across -PI / +PI boundary takes shortest path
  const lerped = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert.ok(Math.abs(Math.abs(lerped) - Math.PI) < 0.05);
});
