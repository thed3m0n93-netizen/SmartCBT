import test from "node:test";
import assert from "node:assert/strict";
import {
  clampIndex,
  computeCoverFlowCardMetrics,
  computeDockTileMetrics,
  getCoverFlowWindow,
} from "./collection-views";

test("clampIndex handles empty, negative, and out-of-range values", () => {
  assert.equal(clampIndex(5, 0), 0);
  assert.equal(clampIndex(-3, 10), 0);
  assert.equal(clampIndex(12, 10), 9);
  assert.equal(clampIndex(4.8, 10), 4);
  assert.equal(clampIndex(Number.NaN, 10), 0);
});

test("getCoverFlowWindow caps DOM nodes for large datasets", () => {
  const empty = getCoverFlowWindow(0, 0);
  assert.deepEqual(empty, []);

  const atStart = getCoverFlowWindow(500, 0, 3);
  assert.deepEqual(
    atStart.map((x) => x.index),
    [0, 1, 2, 3],
  );
  assert.deepEqual(
    atStart.map((x) => x.offset),
    [0, 1, 2, 3],
  );

  const inMiddle = getCoverFlowWindow(500, 250, 3);
  assert.equal(inMiddle.length, 7);
  assert.deepEqual(
    inMiddle.map((x) => x.index),
    [247, 248, 249, 250, 251, 252, 253],
  );
  assert.deepEqual(
    inMiddle.map((x) => x.offset),
    [-3, -2, -1, 0, 1, 2, 3],
  );

  const atEnd = getCoverFlowWindow(500, 499, 3);
  assert.deepEqual(
    atEnd.map((x) => x.index),
    [496, 497, 498, 499],
  );
});

test("computeCoverFlowCardMetrics centers offset 0 and angles neighbors symmetrically", () => {
  const center = computeCoverFlowCardMetrics(0);
  assert.equal(center.isCenter, true);
  assert.equal(center.translateX, 0);
  assert.equal(center.rotateY, 0);
  assert.equal(center.scale, 1);
  assert.equal(center.opacity, 1);

  const left = computeCoverFlowCardMetrics(-1);
  const right = computeCoverFlowCardMetrics(1);
  assert.equal(left.isCenter, false);
  assert.equal(left.translateX, -right.translateX);
  assert.equal(left.rotateY, -right.rotateY);
  assert.ok(left.rotateY > 0);
  assert.ok(right.rotateY < 0);
  assert.ok(left.zIndex < center.zIndex);
  assert.ok(left.opacity > computeCoverFlowCardMetrics(-2).opacity);
  assert.equal(computeCoverFlowCardMetrics(4).opacity, 0);
});

test("computeDockTileMetrics magnifies hovered item and immediate neighbors", () => {
  const restActive = computeDockTileMetrics(2, null, 2);
  const restInactive = computeDockTileMetrics(1, null, 2);
  assert.ok(restActive.scale > restInactive.scale);
  assert.ok(restActive.translateY < restInactive.translateY);

  const hovered = computeDockTileMetrics(3, 3, 0);
  const neighbor = computeDockTileMetrics(2, 3, 0);
  const far = computeDockTileMetrics(7, 3, 0);
  assert.ok(hovered.scale > neighbor.scale);
  assert.ok(neighbor.scale > far.scale);
  assert.ok(hovered.zIndex > neighbor.zIndex);
});
