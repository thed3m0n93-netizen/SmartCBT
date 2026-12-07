import * as THREE from 'three';
import { MAP_SIZE, type FloorType, type ObjectType, type SchoolMapData } from '../schoolMap';
import {
  createCanvasTexture,
  createChalkboardTexture,
  createChessBoardTexture,
  createFlagTexture,
  createGrassGroundTexture,
  createSoccerBallTexture,
} from './glUtils';

export interface CampusWorld3D {
  group: THREE.Group;
  flagMesh: THREE.Mesh;
  moveRing: THREE.Mesh;
  ballPool: THREE.Mesh[];
  soccerBallMesh: THREE.Mesh;
  soccerBallShadow: THREE.Mesh;
  updateAnimations: (timeSec: number) => void;
  dispose: () => void;
}

const FLOOR_PALETTE: Record<FloorType, [string, string]> = {
  grass: ['#4ec97c', '#40b96e'],
  paving: ['#cbd5e1', '#b6c3d3'],
  corridor: ['#fef3c7', '#fde68a'],
  class_floor: ['#f8fafc', '#e6edf5'],
  lib_floor: ['#d9b084', '#cba073'],
  kantin_floor: ['#e0f2fe', '#c8e9fd'],
  court: ['#ea580c', '#dc4e09'],
  court_key: ['#0ea5e9', '#0284c7'],
  chess_plaza: ['#e6d5bc', '#d8c3a5'],
  soccer_turf: ['#22c55e', '#16a34a'],
  track: ['#e11d48', '#be123c'],
};

function makeStdMat(
  color: string | number,
  roughness = 0.72,
  metalness = 0.06,
  extra?: Partial<THREE.MeshStandardMaterialParameters>
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness,
    metalness,
    ...extra,
  });
}

function addInstanceMatrices(
  mesh: THREE.InstancedMesh,
  positions: { x: number; y: number; z: number; sx?: number; sy?: number; sz?: number; ry?: number }[],
  colors?: THREE.Color[]
) {
  const dummy = new THREE.Object3D();
  positions.forEach((p, idx) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.ry ?? 0, 0);
    dummy.scale.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
    if (colors && colors[idx]) {
      mesh.setColorAt(idx, colors[idx]);
    }
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (colors && mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
}

export function buildCampus3D(map: SchoolMapData, castShadow: boolean): CampusWorld3D {
  const group = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTexs.push(t);
    return t;
  };

  // 1. Extended Ground Surround so 44x44 campus never looks like a floating slab
  const grassTex = trackTex(createGrassGroundTexture());
  grassTex.repeat.set(40, 40);
  const surroundGeo = trackGeo(new THREE.PlaneGeometry(220, 220));
  surroundGeo.rotateX(-Math.PI / 2);
  const surroundMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: grassTex,
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const surroundPlane = new THREE.Mesh(surroundGeo, surroundMat);
  surroundPlane.position.set(MAP_SIZE / 2, -0.02, MAP_SIZE / 2);
  surroundPlane.receiveShadow = castShadow;
  group.add(surroundPlane);

  // Subtle entrance road extension south of main gate
  const roadMat = trackMat(makeStdMat('#94a3b8', 0.85, 0.04));
  const roadGeo = trackGeo(new THREE.BoxGeometry(4.2, 0.03, 24));
  const outerRoad = new THREE.Mesh(roadGeo, roadMat);
  outerRoad.position.set(16, -0.005, MAP_SIZE + 11.5);
  outerRoad.receiveShadow = castShadow;
  group.add(outerRoad);

  // 2. Instanced Campus Floor Tiles (non-grass tiles raised by +0.025m)
  const tileGeo = trackGeo(new THREE.BoxGeometry(0.985, 0.04, 0.985));
  const tileMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.04,
    })
  );

  const floorPositions: { x: number; y: number; z: number }[] = [];
  const floorColors: THREE.Color[] = [];
  const grassTilePositions: { x: number; y: number; z: number }[] = [];
  const grassTileColors: THREE.Color[] = [];

  for (let wy = 0; wy < MAP_SIZE; wy++) {
    for (let wx = 0; wx < MAP_SIZE; wx++) {
      const fType = map.floor[wy][wx];
      const pal = FLOOR_PALETTE[fType] || FLOOR_PALETTE.grass;
      const colHex = (wx + wy) % 2 === 0 ? pal[0] : pal[1];
      if (fType === 'grass') {
        grassTilePositions.push({ x: wx + 0.5, y: 0, z: wy + 0.5 });
        grassTileColors.push(new THREE.Color(colHex));
      } else {
        floorPositions.push({ x: wx + 0.5, y: 0.02, z: wy + 0.5 });
        floorColors.push(new THREE.Color(colHex));
      }
    }
  }

  if (grassTilePositions.length > 0) {
    const grassGeo = trackGeo(new THREE.PlaneGeometry(0.99, 0.99));
    grassGeo.rotateX(-Math.PI / 2);
    const grassTileMat = trackMat(makeStdMat('#ffffff', 0.9, 0.0));
    const grassInst = new THREE.InstancedMesh(grassGeo, grassTileMat, grassTilePositions.length);
    grassInst.receiveShadow = castShadow;
    addInstanceMatrices(
      grassInst,
      grassTilePositions.map((p) => ({ x: p.x, y: 0.004, z: p.z })),
      grassTileColors
    );
    group.add(grassInst);
  }

  if (floorPositions.length > 0) {
    const floorInst = new THREE.InstancedMesh(tileGeo, tileMat, floorPositions.length);
    floorInst.receiveShadow = castShadow;
    addInstanceMatrices(floorInst, floorPositions, floorColors);
    group.add(floorInst);
  }

  // Basketball Court Lines (Y = 0.048 above court tiles)
  const lineMat = trackMat(makeStdMat('#f8fafc', 0.55, 0.02));
  const addCourtLine = (x: number, z: number, w: number, d: number) => {
    const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.012, d)), lineMat);
    m.position.set(x, 0.048, z);
    group.add(m);
  };
  addCourtLine(25.5, 15.12, 8.6, 0.1);
  addCourtLine(25.5, 26.88, 8.6, 0.1);
  addCourtLine(21.15, 21, 0.1, 11.7);
  addCourtLine(29.85, 21, 0.1, 11.7);
  addCourtLine(25.5, 21, 8.6, 0.1);
  const centerCircle = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(1.3, 1.44, 28)),
    lineMat
  );
  centerCircle.rotation.x = -Math.PI / 2;
  centerCircle.position.set(25.5, 0.052, 21);
  group.add(centerCircle);

  // Soccer Stadium Pitch Markings (x: 31..42, z: 15..40 -> turf 31.25..41.75, 15.55..39.45)
  const addSoccerLine = (x: number, z: number, w: number, d: number) => {
    const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.014, d)), lineMat);
    m.position.set(x, 0.049, z);
    group.add(m);
  };
  // Sidelines & Goal lines
  addSoccerLine(31.25, 27.5, 0.12, 24.0);
  addSoccerLine(41.75, 27.5, 0.12, 24.0);
  addSoccerLine(36.5, 15.55, 10.6, 0.12);
  addSoccerLine(36.5, 39.45, 10.6, 0.12);
  // Halfway line
  addSoccerLine(36.5, 27.5, 10.5, 0.12);
  // Center kickoff circle & spot
  const soccerCircle = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(1.85, 1.98, 32)),
    lineMat
  );
  soccerCircle.rotation.x = -Math.PI / 2;
  soccerCircle.position.set(36.5, 0.053, 27.5);
  const kickoffSpot = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.18, 16)),
    lineMat
  );
  kickoffSpot.rotation.x = -Math.PI / 2;
  kickoffSpot.position.set(36.5, 0.054, 27.5);
  group.add(soccerCircle, kickoffSpot);
  // North Penalty Box (z: 15.55..18.95)
  addSoccerLine(36.5, 18.95, 5.8, 0.1);
  addSoccerLine(33.6, 17.25, 0.1, 3.4);
  addSoccerLine(39.4, 17.25, 0.1, 3.4);
  // South Penalty Box (z: 36.05..39.45)
  addSoccerLine(36.5, 36.05, 5.8, 0.1);
  addSoccerLine(33.6, 37.75, 0.1, 3.4);
  addSoccerLine(39.4, 37.75, 0.1, 3.4);

  // Room label floor plaques / trim cornice for visual depth
  const corniceMat = trackMat(makeStdMat('#334155', 0.55, 0.15));
  const roomBounds = [
    { x1: 2, y1: 2, x2: 11, y2: 10 },
    { x1: 13, y1: 2, x2: 22, y2: 10 },
    { x1: 24, y1: 2, x2: 29, y2: 10 },
  ];
  roomBounds.forEach((rb) => {
    const w = rb.x2 - rb.x1 + 1;
    const d = rb.y2 - rb.y1 + 1;
    const cx = rb.x1 + w / 2;
    const cz = rb.y1 + d / 2;
    // Overhead architectural beam frame hinting at roof cutaway
    const beamH = 1.92;
    const nBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.15, 0.12, 0.24)), corniceMat);
    nBeam.position.set(cx, beamH, rb.y1 + 0.5);
    const wBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.12, d + 0.15)), corniceMat);
    wBeam.position.set(rb.x1 + 0.5, beamH, cz);
    const eBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.12, d + 0.15)), corniceMat);
    eBeam.position.set(rb.x2 + 0.5, beamH, cz);
    group.add(nBeam, wBeam, eBeam);
  });

  // Stadium Floodlights at the 4 corners of Lapangan Sepak Bola
  const floodPoleMat = trackMat(makeStdMat('#475569', 0.4, 0.65));
  const floodGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfde047,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    })
  );
  const floodCorners: [number, number, number][] = [
    [30.5, 14.8, Math.PI / 4],
    [42.4, 14.8, -Math.PI / 4],
    [30.5, 40.2, (3 * Math.PI) / 4],
    [42.4, 40.2, -(3 * Math.PI) / 4],
  ];
  floodCorners.forEach(([fx, fz, yaw]) => {
    const tower = new THREE.Group();
    tower.position.set(fx, 0.04, fz);
    tower.rotation.y = yaw;
    const mast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 3.8, 8)), floodPoleMat);
    mast.position.y = 1.9;
    mast.castShadow = castShadow;
    const head = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.75, 0.28, 0.18)), floodPoleMat);
    head.position.set(0, 3.82, 0.08);
    const lamp = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.64, 0.18, 0.05)), floodGlowMat);
    lamp.position.set(0, 3.82, 0.18);
    tower.add(mast, head, lamp);
    group.add(tower);
  });

  // Corner Flags around Soccer Pitch
  const cornerFlagMat = trackMat(makeStdMat('#ef4444', 0.5, 0.1));
  const cornerFlagPoleMat = trackMat(makeStdMat('#f8fafc', 0.3, 0.4));
  [
    [31.25, 15.55],
    [41.75, 15.55],
    [31.25, 39.45],
    [41.75, 39.45],
  ].forEach(([cfx, cfz]) => {
    const cf = new THREE.Group();
    cf.position.set(cfx, 0.04, cfz);
    const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.72, 6)), cornerFlagPoleMat);
    post.position.y = 0.36;
    const pennant = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.15, 0.02)), cornerFlagMat);
    pennant.position.set(0.12, 0.64, 0);
    cf.add(post, pennant);
    group.add(cf);
  });

  // Shared Materials for Objects
  const matWallCream = trackMat(makeStdMat('#f1f5f9', 0.78, 0.04));
  const matWallBase = trackMat(makeStdMat('#94a3b8', 0.65, 0.12));
  const matGlass = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      roughness: 0.15,
      metalness: 0.2,
      transparent: true,
      opacity: 0.58,
    })
  );
  const matBrick = trackMat(makeStdMat('#c2593f', 0.88, 0.03));
  const matBrickCap = trackMat(makeStdMat('#e2e8f0', 0.65, 0.08));
  const matWood = trackMat(makeStdMat('#925224', 0.68, 0.05));
  const matWoodLight = trackMat(makeStdMat('#d99b52', 0.64, 0.04));
  const matSteel = trackMat(makeStdMat('#64748b', 0.35, 0.7));
  const matChrome = trackMat(makeStdMat('#e2e8f0', 0.2, 0.85));
  const matTrunk = trackMat(makeStdMat('#6b3f1d', 0.88, 0.02));
  const matLeaf1 = trackMat(makeStdMat('#16a34a', 0.78, 0.02));
  const matLeaf2 = trackMat(makeStdMat('#22c55e', 0.76, 0.02));
  const matLeaf3 = trackMat(makeStdMat('#15803d', 0.8, 0.02));
  const matLockerBlue = trackMat(makeStdMat('#3b82f6', 0.45, 0.35));
  const matLockerTrim = trackMat(makeStdMat('#1e40af', 0.4, 0.4));
  const matHoopOrange = trackMat(makeStdMat('#ea580c', 0.45, 0.25));
  const matBoardTex = trackTex(createChalkboardTexture());
  const matBoardFace = trackMat(
    new THREE.MeshStandardMaterial({ map: matBoardTex, roughness: 0.7, metalness: 0.05 })
  );
  const matFlagTex = trackTex(createFlagTexture());
  const matFlag = trackMat(
    new THREE.MeshStandardMaterial({
      map: matFlagTex,
      roughness: 0.65,
      metalness: 0.02,
      side: THREE.DoubleSide,
    })
  );
  const matChessTex = trackTex(createChessBoardTexture());
  const matChessFace = trackMat(
    new THREE.MeshStandardMaterial({ map: matChessTex, roughness: 0.45, metalness: 0.08 })
  );
  const matChessWhitePiece = trackMat(makeStdMat('#fef3c7', 0.35, 0.1));
  const matChessBlackPiece = trackMat(makeStdMat('#1e293b', 0.35, 0.15));
  const matGoalNet = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      wireframe: true,
      roughness: 0.65,
    })
  );

  // Collect repeated architectural blocks for InstancedMesh speed
  const wallCoords: { x: number; y: number; z: number }[] = [];
  const brickCoords: { x: number; y: number; z: number }[] = [];

  let flagMesh: THREE.Mesh | null = null;

  const addTreeAt = (cx: number, cz: number, scale = 1) => {
    const tree = new THREE.Group();
    tree.position.set(cx, 0, cz);
    const trunk = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.11 * scale, 0.17 * scale, 1.05 * scale, 8)),
      matTrunk
    );
    trunk.position.y = 0.52 * scale;
    trunk.castShadow = castShadow;
    const c1 = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.62 * scale, 1)), matLeaf1);
    c1.position.set(0, 1.45 * scale, 0);
    c1.castShadow = castShadow;
    const c2 = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.46 * scale, 1)), matLeaf2);
    c2.position.set(0.26 * scale, 1.28 * scale, 0.18 * scale);
    c2.castShadow = castShadow;
    const c3 = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.44 * scale, 1)), matLeaf3);
    c3.position.set(-0.24 * scale, 1.25 * scale, -0.15 * scale);
    tree.add(trunk, c1, c2, c3);
    group.add(tree);
  };

  const bookColors = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#06b6d4'];
  const bookMats = bookColors.map((hex) => trackMat(makeStdMat(hex, 0.65, 0.05)));

  const buildObject3D = (type: ObjectType, wx: number, wy: number) => {
    const cx = wx + 0.5;
    const cz = wy + 0.5;
    const floorY = map.floor[wy][wx] === 'grass' ? 0 : 0.04;

    if (type === 'wall') {
      wallCoords.push({ x: cx, y: 0, z: cz });
      return;
    }

    if (type === 'brick_wall') {
      brickCoords.push({ x: cx, y: 0, z: cz });
      return;
    }

    if (type === 'window_wall') {
      const win = new THREE.Group();
      win.position.set(cx, 0, cz);
      const lower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 0.72, 1)), matWallCream);
      lower.position.y = 0.36;
      lower.castShadow = castShadow;
      lower.receiveShadow = castShadow;
      const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.02, 0.14, 1.02)), matWallBase);
      plinth.position.y = 0.07;
      const glass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.68, 0.32)), matGlass);
      glass.position.y = 1.06;
      const lintel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 0.42, 1)), matWallCream);
      lintel.position.y = 1.61;
      lintel.castShadow = castShadow;
      const mullion = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.68, 0.4)), matSteel);
      mullion.position.y = 1.06;
      win.add(lower, plinth, glass, lintel, mullion);
      group.add(win);
      return;
    }

    if (type === 'desk') {
      const desk = new THREE.Group();
      desk.position.set(cx, floorY, cz);
      const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.07, 0.52)), matWoodLight);
      top.position.y = 0.54;
      top.castShadow = castShadow;
      top.receiveShadow = castShadow;
      const legGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.52, 0.055));
      [
        [-0.32, -0.2],
        [0.32, -0.2],
        [-0.32, 0.2],
        [0.32, 0.2],
      ].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(legGeo, matSteel);
        leg.position.set(lx, 0.26, lz);
        desk.add(leg);
      });
      const book = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.22, 0.03, 0.16)),
        bookMats[(wx + wy) % bookMats.length]
      );
      book.position.set(0.1, 0.59, 0.02);
      book.rotation.y = 0.2;
      const paper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.015, 0.2)), matBrickCap);
      paper.position.set(-0.15, 0.583, -0.02);
      desk.add(top, book, paper);
      group.add(desk);
      return;
    }

    if (type === 'chair') {
      const chair = new THREE.Group();
      chair.position.set(cx, floorY, cz);
      const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.05, 0.4)), matWood);
      seat.position.y = 0.34;
      seat.castShadow = castShadow;
      const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.38, 0.055)), matWood);
      back.position.set(0, 0.55, 0.17);
      back.castShadow = castShadow;
      const legGeo = trackGeo(new THREE.BoxGeometry(0.045, 0.34, 0.045));
      [
        [-0.16, -0.15],
        [0.16, -0.15],
        [-0.16, 0.15],
        [0.16, 0.15],
      ].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(legGeo, matSteel);
        leg.position.set(lx, 0.17, lz);
        chair.add(leg);
      });
      chair.add(seat, back);
      group.add(chair);
      return;
    }

    if (type === 'board') {
      const board = new THREE.Group();
      board.position.set(cx, floorY, cz);
      const wallBehind = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 1.82, 0.96)), matWallCream);
      wallBehind.position.y = 0.91;
      const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.96, 0.84, 0.1)), matWood);
      frame.position.set(0, 1.15, 0.48);
      const face = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.86, 0.72, 0.03)), matBoardFace);
      face.position.set(0, 1.15, 0.525);
      const ledge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.92, 0.05, 0.14)), matWoodLight);
      ledge.position.set(0, 0.72, 0.54);
      board.add(wallBehind, frame, face, ledge);
      group.add(board);
      return;
    }

    if (type === 'bookshelf') {
      const shelf = new THREE.Group();
      shelf.position.set(cx, floorY, cz);
      const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 1.38, 0.48)), matWood);
      frame.position.y = 0.69;
      frame.castShadow = castShadow;
      frame.receiveShadow = castShadow;
      shelf.add(frame);
      [0.32, 0.7, 1.06].forEach((sy, rowIdx) => {
        const plank = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.76, 0.04, 0.44)),
          matWoodLight
        );
        plank.position.set(0, sy - 0.12, 0.04);
        shelf.add(plank);
        for (let b = 0; b < 5; b++) {
          const bh = 0.18 + ((b + rowIdx) % 3) * 0.03;
          const bk = new THREE.Mesh(
            trackGeo(new THREE.BoxGeometry(0.11, bh, 0.2)),
            bookMats[(b + rowIdx + wx) % bookMats.length]
          );
          bk.position.set(-0.28 + b * 0.14, sy - 0.1 + bh / 2, 0.18);
          shelf.add(bk);
        }
      });
      group.add(shelf);
      return;
    }

    if (type === 'locker') {
      const locker = new THREE.Group();
      locker.position.set(cx, floorY, cz);
      const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 1.46, 0.52)), matLockerBlue);
      body.position.y = 0.73;
      body.castShadow = castShadow;
      const door = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 1.32, 0.04)), matLockerTrim);
      door.position.set(-0.18, 0.73, 0.26);
      const door2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 1.32, 0.04)), matLockerTrim);
      door2.position.set(0.18, 0.73, 0.26);
      const vent = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 0.08, 0.02)), matChrome);
      vent.position.set(-0.18, 1.2, 0.285);
      locker.add(body, door, door2, vent);
      group.add(locker);
      return;
    }

    if (type === 'stall') {
      const stall = new THREE.Group();
      stall.position.set(cx, floorY, cz);
      const counter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.92, 0.76, 0.78)), matWoodLight);
      counter.position.y = 0.38;
      counter.castShadow = castShadow;
      const trim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 0.08, 0.82)), matHoopOrange);
      trim.position.y = 0.76;
      const poleGeo = trackGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 8));
      const p1 = new THREE.Mesh(poleGeo, matChrome);
      p1.position.set(-0.38, 1.18, -0.32);
      const p2 = new THREE.Mesh(poleGeo, matChrome);
      p2.position.set(0.38, 1.18, 0.32);
      const awning = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.04, 0.14, 0.96)), matHoopOrange);
      awning.position.y = 1.62;
      awning.rotation.z = 0.16;
      awning.castShadow = castShadow;
      const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.05, 0.06, 0.44)), matBrickCap);
      stripe.position.y = 1.64;
      stripe.rotation.z = 0.16;
      const jar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.26, 10)), matGlass);
      jar.position.set(0.18, 0.92, 0.1);
      stall.add(counter, trim, p1, p2, awning, stripe, jar);
      group.add(stall);
      return;
    }

    if (type === 'hoop') {
      const hoop = new THREE.Group();
      hoop.position.set(cx, floorY, cz);
      const facingSouth = wy < 20;
      const dirSign = facingSouth ? 1 : -1;
      const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.07, 0.09, 2.2, 10)), matSteel);
      pole.position.set(0, 1.1, -0.25 * dirSign);
      pole.castShadow = castShadow;
      const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.1, 0.45)), matSteel);
      arm.position.set(0, 2.08, -0.02 * dirSign);
      const board = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.92, 0.64, 0.06)), matBrickCap);
      board.position.set(0, 2.15, 0.2 * dirSign);
      board.castShadow = castShadow;
      const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.21, 0.028, 8, 18)), matHoopOrange);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(0, 1.92, 0.42 * dirSign);
      const net = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.2, 0.11, 0.26, 12, 1, true)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: 0xf8fafc,
            wireframe: true,
            roughness: 0.7,
          })
        )
      );
      net.position.set(0, 1.79, 0.42 * dirSign);
      hoop.add(pole, arm, board, rim, net);
      group.add(hoop);
      return;
    }

    if (type === 'flagpole') {
      const fp = new THREE.Group();
      fp.position.set(cx, floorY, cz);
      const base1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.86, 0.16, 0.86)), matWallBase);
      base1.position.y = 0.08;
      const base2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.18, 0.56)), matBrickCap);
      base2.position.y = 0.25;
      const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.04, 0.055, 3.6, 10)), matChrome);
      pole.position.y = 2.05;
      pole.castShadow = castShadow;
      const finial = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.09, 10, 10)), makeStdMat('#fbbf24', 0.2, 0.8));
      finial.position.y = 3.88;
      const flagGeo = trackGeo(new THREE.PlaneGeometry(1.15, 0.72, 10, 4));
      flagGeo.translate(0.575, 0, 0);
      flagMesh = new THREE.Mesh(flagGeo, matFlag);
      flagMesh.position.set(0.03, 3.42, 0);
      fp.add(base1, base2, pole, finial, flagMesh);
      group.add(fp);
      return;
    }

    if (type === 'podium') {
      const pod = new THREE.Group();
      pod.position.set(cx, floorY, cz);
      const step = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.88, 0.22, 0.82)), matWallBase);
      step.position.y = 0.11;
      const stand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.52, 0.78, 0.42)), matWood);
      stand.position.y = 0.61;
      stand.castShadow = castShadow;
      const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.6, 0.08, 0.48)), matWoodLight);
      top.position.y = 1.02;
      const mic = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 6)), matSteel);
      mic.position.set(0.12, 1.15, 0);
      mic.rotation.z = 0.3;
      pod.add(step, stand, top, mic);
      group.add(pod);
      return;
    }

    if (type === 'bench') {
      const bench = new THREE.Group();
      bench.position.set(cx, floorY, cz);
      const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.82, 0.07, 0.42)), matWoodLight);
      seat.position.y = 0.34;
      seat.castShadow = castShadow;
      const legL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.34, 0.38)), matSteel);
      legL.position.set(-0.32, 0.17, 0);
      const legR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.34, 0.38)), matSteel);
      legR.position.set(0.32, 0.17, 0);
      bench.add(seat, legL, legR);
      group.add(bench);
      return;
    }

    if (type === 'tree') {
      addTreeAt(cx, cz, 0.95 + ((wx * 7 + wy * 13) % 3) * 0.12);
      return;
    }

    if (type === 'flower') {
      const planter = new THREE.Group();
      planter.position.set(cx, floorY, cz);
      const box = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 0.22, 0.68)), matWood);
      box.position.y = 0.11;
      const soil = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.6, 0.06, 0.6)), matTrunk);
      soil.position.y = 0.21;
      const bush = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.24, 10, 8)), matLeaf2);
      bush.position.y = 0.34;
      const flowerColors = ['#fb7185', '#fbbf24', '#c084fc'];
      flowerColors.forEach((fc, i) => {
        const fl = new THREE.Mesh(
          trackGeo(new THREE.SphereGeometry(0.075, 8, 8)),
          trackMat(makeStdMat(fc, 0.6, 0))
        );
        const angle = (i * Math.PI * 2) / 3;
        fl.position.set(Math.cos(angle) * 0.17, 0.46, Math.sin(angle) * 0.17);
        planter.add(fl);
      });
      planter.add(box, soil, bush);
      group.add(planter);
      return;
    }

    if (type === 'gate') {
      const pillar = new THREE.Group();
      pillar.position.set(cx, floorY, cz);
      const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.9, 0.35, 0.9)), matWallBase);
      base.position.y = 0.175;
      const col = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 2.2, 0.68)), matBrickCap);
      col.position.y = 1.4;
      col.castShadow = castShadow;
      const lantern = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.15, 10, 10)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: 0xfef08a,
            emissive: 0xf59e0b,
            emissiveIntensity: 0.7,
            roughness: 0.2,
          })
        )
      );
      lantern.position.y = 2.62;
      pillar.add(base, col, lantern);
      group.add(pillar);
      return;
    }

    if (type === 'chess_table') {
      const table = new THREE.Group();
      table.position.set(cx, floorY, cz);
      const basePlate = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.08, 12)), matSteel);
      basePlate.position.y = 0.04;
      const ped = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.09, 0.12, 0.48, 10)), matSteel);
      ped.position.y = 0.28;
      ped.castShadow = castShadow;
      const rim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.92, 0.08, 0.92)), matWood);
      rim.position.y = 0.54;
      rim.castShadow = castShadow;
      rim.receiveShadow = castShadow;
      const boardSurface = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.74, 0.02, 0.74)), matChessFace);
      boardSurface.position.y = 0.59;
      // Decorative miniature chess pieces on the 3D table
      const wKingBody = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.035, 0.05, 0.14, 8)), matChessWhitePiece);
      wKingBody.position.set(-0.14, 0.67, 0.12);
      const wKingHead = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.035, 8, 8)), matChessWhitePiece);
      wKingHead.position.set(-0.14, 0.76, 0.12);
      const bQueenBody = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.035, 0.05, 0.14, 8)), matChessBlackPiece);
      bQueenBody.position.set(0.14, 0.67, -0.14);
      const bQueenHead = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.035, 8, 8)), matChessBlackPiece);
      bQueenHead.position.set(0.14, 0.76, -0.14);
      const wPawn = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.035, 0.09, 8)), matChessWhitePiece);
      wPawn.position.set(0.05, 0.645, 0.08);
      const bPawn = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.035, 0.09, 8)), matChessBlackPiece);
      bPawn.position.set(-0.05, 0.645, -0.05);
      table.add(
        basePlate,
        ped,
        rim,
        boardSurface,
        wKingBody,
        wKingHead,
        bQueenBody,
        bQueenHead,
        wPawn,
        bPawn
      );
      group.add(table);
      return;
    }

    if (type === 'soccer_goal') {
      const goal = new THREE.Group();
      // Place goal frame right on goal line (wy 15 -> z 15.55, wy 39 -> z 39.45)
      const isNorthGoal = wy < 27;
      const lineZ = isNorthGoal ? 15.55 : 39.45;
      const backDir = isNorthGoal ? -1 : 1;
      goal.position.set(36.5, floorY, lineZ);

      const postH = 1.45;
      const halfW = 1.7; // 3.4m goal mouth matching SOCCER_BOUNDS 34.8..38.2
      const depth = 0.88;

      const postGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, postH, 10));
      const leftPost = new THREE.Mesh(postGeo, matChrome);
      leftPost.position.set(-halfW, postH / 2, 0);
      leftPost.castShadow = castShadow;
      const rightPost = new THREE.Mesh(postGeo, matChrome);
      rightPost.position.set(halfW, postH / 2, 0);
      rightPost.castShadow = castShadow;

      const crossbar = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.055, 0.055, halfW * 2 + 0.1, 10)),
        matChrome
      );
      crossbar.rotation.z = Math.PI / 2;
      crossbar.position.set(0, postH, 0);
      crossbar.castShadow = castShadow;

      // Back top bar & rear ground stanchions
      const backLeft = new THREE.Mesh(postGeo, matChrome);
      backLeft.position.set(-halfW, postH / 2, backDir * depth);
      const backRight = new THREE.Mesh(postGeo, matChrome);
      backRight.position.set(halfW, postH / 2, backDir * depth);
      const sideTopGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.04, depth, 8));
      const topSideL = new THREE.Mesh(sideTopGeo, matChrome);
      topSideL.rotation.x = Math.PI / 2;
      topSideL.position.set(-halfW, postH, (backDir * depth) / 2);
      const topSideR = new THREE.Mesh(sideTopGeo, matChrome);
      topSideR.rotation.x = Math.PI / 2;
      topSideR.position.set(halfW, postH, (backDir * depth) / 2);

      // Net cage
      const backNet = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(halfW * 2, postH, 12, 6)),
        matGoalNet
      );
      backNet.position.set(0, postH / 2, backDir * depth);
      const sideNetGeo = trackGeo(new THREE.PlaneGeometry(depth, postH, 5, 6));
      const sideNetL = new THREE.Mesh(sideNetGeo, matGoalNet);
      sideNetL.rotation.y = Math.PI / 2;
      sideNetL.position.set(-halfW, postH / 2, (backDir * depth) / 2);
      const sideNetR = new THREE.Mesh(sideNetGeo, matGoalNet);
      sideNetR.rotation.y = Math.PI / 2;
      sideNetR.position.set(halfW, postH / 2, (backDir * depth) / 2);
      const roofNet = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(halfW * 2, depth, 12, 4)),
        matGoalNet
      );
      roofNet.rotation.x = Math.PI / 2;
      roofNet.position.set(0, postH, (backDir * depth) / 2);

      goal.add(
        leftPost,
        rightPost,
        crossbar,
        backLeft,
        backRight,
        topSideL,
        topSideR,
        backNet,
        sideNetL,
        sideNetR,
        roofNet
      );
      group.add(goal);
    }
  };

  for (let wy = 0; wy < MAP_SIZE; wy++) {
    for (let wx = 0; wx < MAP_SIZE; wx++) {
      const obj = map.objects[wy][wx];
      if (obj) buildObject3D(obj, wx, wy);
    }
  }

  // Grand School Gate Archway spanning across gate pillars (x:13..18, y:MAP_SIZE-1)
  const gateZ = MAP_SIZE - 0.5;
  const archBeam = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(5.8, 0.54, 0.56)),
    trackMat(makeStdMat('#0f172a', 0.4, 0.35))
  );
  archBeam.position.set(16, 2.55, gateZ);
  archBeam.castShadow = castShadow;
  const signTex = trackTex(
    createCanvasTexture(512, 96, (ctx, w, h) => {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 4;
      ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SMA NUSANTARA HIGH', w / 2, h / 2);
    })
  );
  const archSignMat = trackMat(
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4, metalness: 0.15 })
  );
  const archSignGeo = trackGeo(new THREE.PlaneGeometry(4.8, 0.42));
  const archSignFront = new THREE.Mesh(archSignGeo, archSignMat);
  archSignFront.position.set(16, 2.55, gateZ + 0.29);
  const archSignBack = new THREE.Mesh(archSignGeo, archSignMat);
  archSignBack.position.set(16, 2.55, gateZ - 0.29);
  archSignBack.rotation.y = Math.PI;
  group.add(archBeam, archSignFront, archSignBack);

  // Instanced Interior Walls
  if (wallCoords.length > 0) {
    const wallBodyGeo = trackGeo(new THREE.BoxGeometry(0.995, 1.82, 0.995));
    const wallInst = new THREE.InstancedMesh(wallBodyGeo, matWallCream, wallCoords.length);
    wallInst.castShadow = castShadow;
    wallInst.receiveShadow = castShadow;
    addInstanceMatrices(
      wallInst,
      wallCoords.map((p) => ({ x: p.x, y: 0.91, z: p.z }))
    );
    const plinthGeo = trackGeo(new THREE.BoxGeometry(1.01, 0.14, 1.01));
    const plinthInst = new THREE.InstancedMesh(plinthGeo, matWallBase, wallCoords.length);
    addInstanceMatrices(
      plinthInst,
      wallCoords.map((p) => ({ x: p.x, y: 0.07, z: p.z }))
    );
    group.add(wallInst, plinthInst);
  }

  // Instanced Brick Perimeter Walls
  if (brickCoords.length > 0) {
    const brickGeo = trackGeo(new THREE.BoxGeometry(0.995, 1.15, 0.995));
    const brickInst = new THREE.InstancedMesh(brickGeo, matBrick, brickCoords.length);
    brickInst.castShadow = castShadow;
    brickInst.receiveShadow = castShadow;
    addInstanceMatrices(
      brickInst,
      brickCoords.map((p) => ({ x: p.x, y: 0.575, z: p.z }))
    );
    const capGeo = trackGeo(new THREE.BoxGeometry(1.04, 0.12, 1.04));
    const capInst = new THREE.InstancedMesh(capGeo, matBrickCap, brickCoords.length);
    addInstanceMatrices(
      capInst,
      brickCoords.map((p) => ({ x: p.x, y: 1.2, z: p.z }))
    );
    group.add(brickInst, capInst);
  }

  // Outer campus perimeter trees for natural framing outside the 44x44 school fence
  const outerTrees: [number, number][] = [
    [-3.5, 5],
    [-4.2, 18],
    [-3.5, 33],
    [MAP_SIZE + 3.5, 6],
    [MAP_SIZE + 4.2, 20],
    [MAP_SIZE + 3.5, 34],
    [7, -3.8],
    [22, -4.2],
    [36, -3.8],
    [8, MAP_SIZE + 3.5],
    [25, MAP_SIZE + 3.5],
    [37, MAP_SIZE + 3.8],
  ];
  outerTrees.forEach(([ox, oz], idx) => addTreeAt(ox, oz, 1.15 + (idx % 2) * 0.22));

  // Click-to-move Ground Ring
  const moveRingGeo = trackGeo(new THREE.RingGeometry(0.24, 0.36, 24));
  moveRingGeo.rotateX(-Math.PI / 2);
  const moveRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const moveRing = new THREE.Mesh(moveRingGeo, moveRingMat);
  moveRing.position.y = 0.058;
  moveRing.visible = false;
  group.add(moveRing);

  // Pool of 3D Basketballs for worldEffects
  const ballGeo = trackGeo(new THREE.SphereGeometry(0.19, 14, 12));
  const ballMat = trackMat(makeStdMat('#f97316', 0.5, 0.1));
  const ballPool: THREE.Mesh[] = Array.from({ length: 6 }, () => {
    const m = new THREE.Mesh(ballGeo, ballMat);
    m.visible = false;
    m.castShadow = castShadow;
    group.add(m);
    return m;
  });

  // Live Interactive 3D Soccer Ball + Ground Shadow Disc
  const soccerTex = trackTex(createSoccerBallTexture());
  const soccerBallGeo = trackGeo(new THREE.SphereGeometry(0.22, 16, 14));
  const soccerBallMat = trackMat(
    new THREE.MeshStandardMaterial({ map: soccerTex, roughness: 0.42, metalness: 0.05 })
  );
  const soccerBallMesh = new THREE.Mesh(soccerBallGeo, soccerBallMat);
  soccerBallMesh.position.set(36.5, 0.26, 27.5);
  soccerBallMesh.castShadow = castShadow;
  group.add(soccerBallMesh);

  const soccerShadowGeo = trackGeo(new THREE.CircleGeometry(0.25, 16));
  soccerShadowGeo.rotateX(-Math.PI / 2);
  const soccerShadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    })
  );
  const soccerBallShadow = new THREE.Mesh(soccerShadowGeo, soccerShadowMat);
  soccerBallShadow.position.set(36.5, 0.048, 27.5);
  group.add(soccerBallShadow);

  // Fallback placeholder mesh if flagpole missing
  const safeFlagMesh =
    flagMesh ??
    new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(0.1, 0.1)),
      trackMat(new THREE.MeshBasicMaterial({ visible: false }))
    );

  // Save initial rest X/Z for flag wave vertex deformation
  const flagPos = safeFlagMesh.geometry.attributes.position;
  const flagRestZ = new Float32Array(flagPos.count);
  for (let i = 0; i < flagPos.count; i++) {
    flagRestZ[i] = flagPos.getZ(i);
  }

  const updateAnimations = (timeSec: number) => {
    for (let i = 0; i < flagPos.count; i++) {
      const x = flagPos.getX(i);
      const wave = Math.sin(x * 4.5 - timeSec * 5.2) * 0.11 * Math.min(1, x / 0.8);
      flagPos.setZ(i, flagRestZ[i] + wave);
    }
    flagPos.needsUpdate = true;

    if (moveRing.visible) {
      const pulse = 1 + Math.sin(timeSec * 6.5) * 0.14;
      moveRing.scale.set(pulse, pulse, pulse);
    }
  };

  return {
    group,
    flagMesh: safeFlagMesh,
    moveRing,
    ballPool,
    soccerBallMesh,
    soccerBallShadow,
    updateAnimations,
    dispose: () => {
      ownedGeos.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
      ownedTexs.forEach((t) => t.dispose());
    },
  };
}
