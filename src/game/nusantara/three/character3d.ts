import * as THREE from 'three';
import type {
  BagStyle,
  EyeStyle,
  GlassesStyle,
  HairStyle,
  HeadAccessory,
  PlayerRole,
  ShoeStyle,
} from '../schoolMap';
import type { CharacterConfig } from '../types';
import { createBatikTexture } from './glUtils';

export interface CharacterAppearanceInput {
  role: PlayerRole;
  hairStyle?: HairStyle;
  hairColor: string;
  skinColor: string;
  eyeStyle?: EyeStyle;
  glasses?: GlassesStyle;
  headAccessory?: HeadAccessory;
  bagStyle?: BagStyle;
  shoeStyle?: ShoeStyle;
  accentColor?: string;
}

export interface CharacterRig3D {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  headGroup: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  shadowDisc: THREE.Mesh;
  selfRing: THREE.Mesh;
  appearanceKey: string;
  dispose: () => void;
}

let sharedBatikTex: THREE.CanvasTexture | null = null;
function getBatikTex(): THREE.CanvasTexture {
  if (!sharedBatikTex) {
    sharedBatikTex = createBatikTexture('#1e3a8a', '#f59e0b');
  }
  return sharedBatikTex;
}

function makeMat(
  color: string | number,
  roughness = 0.7,
  metalness = 0.05,
  map?: THREE.Texture
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness,
    metalness,
    map: map ?? null,
  });
}

function getUniformPalette(role: PlayerRole) {
  switch (role) {
    case 'smp':
      return {
        top: '#f8fafc',
        bottom: '#1d4ed8',
        tie: '#1e3a8a',
        blazer: null as string | null,
        trim: '#60a5fa',
        batik: false,
      };
    case 'osis':
      return {
        top: '#f8fafc',
        bottom: '#475569',
        tie: '#991b1b',
        blazer: '#1e3a8a',
        trim: '#f59e0b',
        batik: false,
      };
    case 'guru':
      return {
        top: '#1e3a8a',
        bottom: '#1e293b',
        tie: null as string | null,
        blazer: null as string | null,
        trim: '#d97706',
        batik: true,
      };
    case 'sma':
    default:
      return {
        top: '#f8fafc',
        bottom: '#64748b',
        tie: '#475569',
        blazer: null as string | null,
        trim: '#94a3b8',
        batik: false,
      };
  }
}

export function getAppearanceKey(a: CharacterAppearanceInput): string {
  return [
    a.role,
    a.hairStyle ?? 'short',
    a.hairColor,
    a.skinColor,
    a.eyeStyle ?? 'normal',
    a.glasses ?? 'none',
    a.headAccessory ?? 'none',
    a.bagStyle ?? 'none',
    a.shoeStyle ?? 'sneakers',
    a.accentColor ?? '#0ea5e9',
  ].join('|');
}

function isSkirtStyle(hairStyle: HairStyle, role: PlayerRole): boolean {
  if (role === 'guru') return hairStyle === 'hijab' || hairStyle === 'hijab_shawl';
  return (
    hairStyle === 'bob' ||
    hairStyle === 'ponytail' ||
    hairStyle === 'long' ||
    hairStyle === 'hijab' ||
    hairStyle === 'hijab_shawl'
  );
}

/**
 * Builds an articulated 3D stylized isometric character rig (~1.5m tall,
 * bottom-center pivoted at Y=0). Supports 4 uniforms, 7 hair/hijab silhouettes,
 * 4 eye expressions, 4 glasses styles, 6 head accessories, 4 bag types, and 3 shoe styles.
 */
export function buildCharacterRig3D(
  input: CharacterAppearanceInput | CharacterConfig,
  options: { isSelf?: boolean; castShadow?: boolean } = {}
): CharacterRig3D {
  const hairStyle: HairStyle = input.hairStyle ?? 'short';
  const eyeStyle: EyeStyle = input.eyeStyle ?? 'normal';
  const glasses: GlassesStyle = input.glasses ?? 'none';
  const headAccessory: HeadAccessory = input.headAccessory ?? 'none';
  const bagStyle: BagStyle = input.bagStyle ?? 'none';
  const shoeStyle: ShoeStyle = input.shoeStyle ?? 'sneakers';
  const accentColor = input.accentColor || '#0ea5e9';
  const castShadow = options.castShadow ?? false;

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  const palette = getUniformPalette(input.role);
  const matSkin = trackMat(makeMat(input.skinColor || '#f6d198', 0.68, 0.02));
  const matTop = trackMat(
    palette.batik
      ? makeMat('#ffffff', 0.72, 0.04, getBatikTex())
      : makeMat(palette.top, 0.75, 0.03)
  );
  const matBottom = trackMat(makeMat(palette.bottom, 0.78, 0.04));
  const matHair = trackMat(makeMat(input.hairColor || '#1e293b', 0.62, 0.06));
  const matAccent = trackMat(makeMat(accentColor, 0.45, 0.18));
  const matDark = trackMat(makeMat('#0f172a', 0.55, 0.1));
  const matWhite = trackMat(makeMat('#f8fafc', 0.5, 0.05));
  const matTrim = trackMat(makeMat(palette.trim, 0.35, 0.45));

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Ground contact shadow disc (stays on ground even when character jumps)
  const shadowGeo = trackGeo(new THREE.CircleGeometry(0.32, 20));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    })
  );
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  shadowDisc.position.y = 0.008;
  root.add(shadowDisc);

  // Subtle self indicator ring around feet
  const ringGeo = trackGeo(new THREE.RingGeometry(0.36, 0.43, 28));
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: options.isSelf ? 0.85 : 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const selfRing = new THREE.Mesh(ringGeo, ringMat);
  selfRing.position.y = 0.012;
  selfRing.visible = Boolean(options.isSelf);
  root.add(selfRing);

  // --- Hips & Articulated Legs ---
  const hips = new THREE.Group();
  hips.position.y = 0.46;
  bodyPivot.add(hips);

  const legUpperGeo = trackGeo(new THREE.BoxGeometry(0.145, 0.36, 0.15));
  const shoeBodyColor =
    shoeStyle === 'loafers' ? '#1e293b' : shoeStyle === 'sport' ? accentColor : '#1f2937';
  const matShoe = trackMat(makeMat(shoeBodyColor, shoeStyle === 'loafers' ? 0.3 : 0.6, 0.15));

  const createLeg = (side: -1 | 1) => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.1, 0, 0);

    const isSkirtNoTights =
      isSkirtStyle(hairStyle, input.role) &&
      hairStyle !== 'hijab' &&
      hairStyle !== 'hijab_shawl';
    const shaft = new THREE.Mesh(legUpperGeo, isSkirtNoTights ? matSkin : matBottom);
    shaft.position.y = -0.18;
    shaft.castShadow = castShadow;
    leg.add(shaft);

    // Socks cuff
    const sock = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.152, 0.07, 0.156)),
      matWhite
    );
    sock.position.y = -0.35;
    leg.add(sock);

    // Stylized Shoe
    const shoeBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.165, 0.09, 0.23)),
      matShoe
    );
    shoeBase.position.set(0, -0.415, 0.03);
    shoeBase.castShadow = castShadow;
    leg.add(shoeBase);

    if (shoeStyle !== 'loafers') {
      const sole = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.172, 0.032, 0.24)),
        matWhite
      );
      sole.position.set(0, -0.445, 0.03);
      leg.add(sole);
    }

    if (shoeStyle === 'sport') {
      const stripe = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.174, 0.025, 0.12)),
        matWhite
      );
      stripe.position.set(0, -0.41, 0.01);
      leg.add(stripe);
    } else if (shoeStyle === 'loafers') {
      const buckle = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.08, 0.02, 0.04)),
        matTrim
      );
      buckle.position.set(0, -0.368, 0.08);
      leg.add(buckle);
    } else {
      const cap = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.16, 0.04, 0.07)),
        matAccent
      );
      cap.position.set(0, -0.39, 0.11);
      leg.add(cap);
    }

    return leg;
  };

  const legL = createLeg(-1);
  const legR = createLeg(1);
  hips.add(legL, legR);

  // Pelvis / Skirt
  if (isSkirtStyle(hairStyle, input.role)) {
    const skirt = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.205, 0.295, 0.34, 14)),
      matBottom
    );
    skirt.position.y = -0.05;
    skirt.castShadow = castShadow;
    hips.add(skirt);
  } else {
    const pelvis = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.39, 0.14, 0.23)),
      matBottom
    );
    pelvis.position.y = 0.02;
    pelvis.castShadow = castShadow;
    hips.add(pelvis);
  }

  // --- Torso ---
  const torso = new THREE.Group();
  torso.position.y = 0.08;
  hips.add(torso);

  const chest = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.41, 0.43, 0.24)),
    matTop
  );
  chest.position.y = 0.22;
  chest.castShadow = castShadow;
  torso.add(chest);

  // Collar / Shirt V-neck
  const collar = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.22, 0.06, 0.252)),
    palette.batik ? matTrim : matWhite
  );
  collar.position.y = 0.42;
  torso.add(collar);

  // Blazer & Tie details
  if (palette.blazer) {
    const matBlazer = trackMat(makeMat(palette.blazer, 0.65, 0.08));
    const blazerL = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.145, 0.44, 0.258)),
      matBlazer
    );
    blazerL.position.set(-0.14, 0.22, 0);
    const blazerR = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.145, 0.44, 0.258)),
      matBlazer
    );
    blazerR.position.set(0.14, 0.22, 0);
    const blazerBack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.42, 0.44, 0.09)),
      matBlazer
    );
    blazerBack.position.set(0, 0.22, -0.09);
    const badge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.065, 0.065, 0.02)),
      matTrim
    );
    badge.position.set(0.13, 0.31, 0.135);
    torso.add(blazerL, blazerR, blazerBack, badge);
  } else if (!palette.batik) {
    const pocket = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.075, 0.075, 0.02)),
      matBottom
    );
    pocket.position.set(0.115, 0.3, 0.125);
    torso.add(pocket);
  }

  if (palette.tie) {
    const matTie = trackMat(makeMat(palette.tie, 0.6, 0.08));
    const tie = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.065, 0.25, 0.03)), matTie);
    tie.position.set(0, 0.27, 0.128);
    torso.add(tie);
  }

  // Belt
  const belt = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.055, 0.252)), matDark);
  belt.position.y = 0.02;
  torso.add(belt);

  // --- Bags & Backpacks ---
  if (bagStyle === 'backpack') {
    const pack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.32, 0.36, 0.16)),
      matAccent
    );
    pack.position.set(0, 0.23, -0.19);
    pack.castShadow = castShadow;
    const flap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.26, 0.15, 0.05)),
      matDark
    );
    flap.position.set(0, 0.15, -0.27);
    const strapGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.38, 0.27));
    const strapL = new THREE.Mesh(strapGeo, matDark);
    strapL.position.set(-0.13, 0.24, -0.01);
    const strapR = new THREE.Mesh(strapGeo, matDark);
    strapR.position.set(0.13, 0.24, -0.01);
    torso.add(pack, flap, strapL, strapR);
  } else if (bagStyle === 'sling') {
    const strap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.055, 0.49, 0.27)),
      matDark
    );
    strap.position.set(0, 0.23, 0);
    strap.rotation.z = 0.65;
    const pouch = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.2, 0.16, 0.1)),
      matAccent
    );
    pouch.position.set(-0.14, 0.14, -0.16);
    pouch.rotation.y = 0.3;
    torso.add(strap, pouch);
  } else if (bagStyle === 'tote') {
    const bag = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.09, 0.26, 0.22)),
      matAccent
    );
    bag.position.set(-0.25, 0.06, -0.02);
    const handle = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.03, 0.22, 0.09)),
      matDark
    );
    handle.position.set(-0.23, 0.25, -0.02);
    torso.add(bag, handle);
  }

  // --- Articulated Arms ---
  const armSleeveGeo = trackGeo(new THREE.BoxGeometry(0.125, 0.19, 0.135));
  const armForeGeo = trackGeo(new THREE.BoxGeometry(0.105, 0.21, 0.115));
  const armMat = palette.blazer
    ? trackMat(makeMat(palette.blazer, 0.65, 0.08))
    : matTop;

  const createArm = (side: -1 | 1) => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.275, 0.39, 0);

    const sleeve = new THREE.Mesh(armSleeveGeo, armMat);
    sleeve.position.y = -0.08;
    sleeve.castShadow = castShadow;
    arm.add(sleeve);

    const hand = new THREE.Mesh(armForeGeo, matSkin);
    hand.position.y = -0.26;
    hand.castShadow = castShadow;
    arm.add(hand);

    return arm;
  };

  const armL = createArm(-1);
  const armR = createArm(1);
  torso.add(armL, armR);

  // --- Neck & Head ---
  const neck = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.075, 0.085, 0.1, 10)),
    matSkin
  );
  neck.position.y = 0.47;
  torso.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.y = 0.5;
  torso.add(headGroup);

  const headGeo = trackGeo(new THREE.SphereGeometry(0.245, 18, 14));
  headGeo.scale(1.03, 0.98, 0.98);
  const headMesh = new THREE.Mesh(headGeo, matSkin);
  headMesh.position.y = 0.22;
  headMesh.castShadow = castShadow;
  headGroup.add(headMesh);

  // Ears (hidden cleanly if wearing hijab)
  if (hairStyle !== 'hijab' && hairStyle !== 'hijab_shawl') {
    const earGeo = trackGeo(new THREE.SphereGeometry(0.052, 8, 8));
    const earL = new THREE.Mesh(earGeo, matSkin);
    earL.position.set(-0.245, 0.21, 0);
    const earR = new THREE.Mesh(earGeo, matSkin);
    earR.position.set(0.245, 0.21, 0);
    headGroup.add(earL, earR);
  }

  // --- Eyes & Expressions ---
  const eyeZ = 0.226;
  const eyeY = 0.22;
  const eyeOffsetX = 0.09;

  if (eyeStyle === 'cheerful') {
    const arcGeo = trackGeo(new THREE.TorusGeometry(0.032, 0.009, 6, 10, Math.PI));
    const arcL = new THREE.Mesh(arcGeo, matDark);
    arcL.position.set(-eyeOffsetX, eyeY - 0.005, eyeZ);
    const arcR = new THREE.Mesh(arcGeo, matDark);
    arcR.position.set(eyeOffsetX, eyeY - 0.005, eyeZ);
    headGroup.add(arcL, arcR);

    const matBlush = trackMat(makeMat('#fb7185', 0.85, 0));
    const blushGeo = trackGeo(new THREE.SphereGeometry(0.034, 8, 6));
    blushGeo.scale(1.3, 0.65, 0.4);
    const bL = new THREE.Mesh(blushGeo, matBlush);
    bL.position.set(-0.145, 0.155, 0.202);
    const bR = new THREE.Mesh(blushGeo, matBlush);
    bR.position.set(0.145, 0.155, 0.202);
    headGroup.add(bL, bR);
  } else {
    const eyeH = eyeStyle === 'cool' ? 0.022 : 0.044;
    const eyeGeo = trackGeo(new THREE.BoxGeometry(0.038, eyeH, 0.02));
    const eyeL = new THREE.Mesh(eyeGeo, matDark);
    eyeL.position.set(-eyeOffsetX, eyeY, eyeZ);
    const eyeR = new THREE.Mesh(eyeGeo, matDark);
    eyeR.position.set(eyeOffsetX, eyeY, eyeZ);
    headGroup.add(eyeL, eyeR);

    if (eyeStyle === 'normal') {
      const glintGeo = trackGeo(new THREE.BoxGeometry(0.015, 0.015, 0.01));
      const gL = new THREE.Mesh(glintGeo, matWhite);
      gL.position.set(-eyeOffsetX + 0.008, eyeY + 0.012, eyeZ + 0.01);
      const gR = new THREE.Mesh(glintGeo, matWhite);
      gR.position.set(eyeOffsetX + 0.008, eyeY + 0.012, eyeZ + 0.01);
      headGroup.add(gL, gR);
    }

    if (eyeStyle === 'focused' || eyeStyle === 'cool') {
      const browGeo = trackGeo(new THREE.BoxGeometry(0.056, 0.014, 0.018));
      const browL = new THREE.Mesh(browGeo, matDark);
      browL.position.set(-eyeOffsetX, eyeY + 0.045, eyeZ);
      browL.rotation.z = eyeStyle === 'focused' ? -0.26 : 0.08;
      const browR = new THREE.Mesh(browGeo, matDark);
      browR.position.set(eyeOffsetX, eyeY + 0.045, eyeZ);
      browR.rotation.z = eyeStyle === 'focused' ? 0.26 : -0.08;
      headGroup.add(browL, browR);
    }
  }

  // Subtle smile
  const mouth = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.055, 0.013, 0.015)),
    trackMat(makeMat('#9a3412', 0.8, 0))
  );
  mouth.position.set(0, 0.13, 0.228);
  headGroup.add(mouth);

  // --- Glasses ---
  if (glasses !== 'none') {
    const glassZ = 0.246;
    const frameMat = trackMat(
      makeMat(
        glasses === 'round' ? '#eab308' : '#0f172a',
        0.25,
        glasses === 'round' ? 0.65 : 0.3
      )
    );
    const bridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.014, 0.018)), frameMat);
    bridge.position.set(0, eyeY + 0.006, glassZ);
    headGroup.add(bridge);

    const templeGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.014, 0.22));
    const tL = new THREE.Mesh(templeGeo, frameMat);
    tL.position.set(-0.185, eyeY + 0.006, 0.13);
    const tR = new THREE.Mesh(templeGeo, frameMat);
    tR.position.set(0.185, eyeY + 0.006, 0.13);
    headGroup.add(tL, tR);

    if (glasses === 'round') {
      const rimGeo = trackGeo(new THREE.TorusGeometry(0.052, 0.01, 8, 16));
      const rL = new THREE.Mesh(rimGeo, frameMat);
      rL.position.set(-eyeOffsetX, eyeY, glassZ);
      const rR = new THREE.Mesh(rimGeo, frameMat);
      rR.position.set(eyeOffsetX, eyeY, glassZ);
      headGroup.add(rL, rR);
    } else {
      const lensMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: glasses === 'shades' ? 0x090d16 : 0xbae6fd,
          roughness: 0.15,
          metalness: 0.25,
          transparent: glasses !== 'shades',
          opacity: glasses === 'shades' ? 0.96 : 0.32,
        })
      );
      const frameGeo = trackGeo(new THREE.BoxGeometry(0.105, 0.072, 0.018));
      const lensGeo = trackGeo(new THREE.BoxGeometry(0.088, 0.056, 0.022));
      const fL = new THREE.Mesh(frameGeo, frameMat);
      fL.position.set(-eyeOffsetX, eyeY, glassZ);
      const fR = new THREE.Mesh(frameGeo, frameMat);
      fR.position.set(eyeOffsetX, eyeY, glassZ);
      const lL = new THREE.Mesh(lensGeo, lensMat);
      lL.position.set(-eyeOffsetX, eyeY, glassZ + 0.002);
      const lR = new THREE.Mesh(lensGeo, lensMat);
      lR.position.set(eyeOffsetX, eyeY, glassZ + 0.002);
      headGroup.add(fL, fR, lL, lR);
    }
  }

  // --- Hair & Hijab 3D Sculpting ---
  if (hairStyle === 'hijab' || hairStyle === 'hijab_shawl') {
    const matCiput = trackMat(makeMat('#0f172a', 0.8, 0.02));
    // Inner underscarf band
    const ciput = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.258, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56)),
      matCiput
    );
    ciput.position.y = 0.23;
    headGroup.add(ciput);

    // Outer Hijab hood enveloping crown, sides, and back cleanly
    const hood = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.278, 18, 14, -Math.PI * 0.25, Math.PI * 1.5, 0, Math.PI * 0.78)),
      matHair
    );
    hood.position.set(0, 0.225, -0.02);
    hood.rotation.y = Math.PI * 0.75;
    hood.castShadow = castShadow;
    headGroup.add(hood);

    const crownCover = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.275, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52)),
      matHair
    );
    crownCover.position.set(0, 0.242, -0.015);
    headGroup.add(crownCover);

    // Neck & chest drape
    const neckWrap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.19, 0.24, 0.22, 14)),
      matHair
    );
    neckWrap.position.set(0, 0.01, -0.01);
    headGroup.add(neckWrap);

    const chestDrape = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.24, 0.29, 10)),
      matHair
    );
    chestDrape.rotation.x = Math.PI;
    chestDrape.scale.set(1.05, 1, 0.55);
    chestDrape.position.set(0, 0.34, 0.06);
    torso.add(chestDrape);

    if (hairStyle === 'hijab_shawl') {
      // Draped pashmina wrap tail across shoulder
      const shawlWrap = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.16, 0.32, 0.14)),
        matHair
      );
      shawlWrap.position.set(0.17, 0.31, 0.05);
      shawlWrap.rotation.z = -0.22;
      shawlWrap.castShadow = castShadow;
      torso.add(shawlWrap);

      const frontFold = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.205, 0.042, 8, 16, Math.PI * 1.1)),
        matHair
      );
      frontFold.rotation.x = Math.PI * 0.42;
      frontFold.rotation.z = Math.PI * 0.95;
      frontFold.position.set(0, 0.03, 0.04);
      headGroup.add(frontFold);
    }
  } else {
    // Base hair dome covering upper + back skull
    const crown = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.264, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.58)),
      matHair
    );
    crown.position.set(0, 0.23, -0.01);
    crown.castShadow = castShadow;
    headGroup.add(crown);

    const backHair = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.46, 0.24, 0.2)),
      matHair
    );
    backHair.position.set(0, 0.2, -0.15);
    backHair.castShadow = castShadow;
    headGroup.add(backHair);

    // Front bangs
    const bangs = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.4, 0.09, 0.12)),
      matHair
    );
    bangs.position.set(0, 0.39, 0.16);
    bangs.rotation.x = 0.28;
    headGroup.add(bangs);

    if (hairStyle === 'spiky') {
      const hasCrownHat = headAccessory === 'cap' || headAccessory === 'peci';
      const spikeGeo = trackGeo(new THREE.ConeGeometry(0.072, hasCrownHat ? 0.1 : 0.17, 6));
      const offsets: [number, number, number, number, number][] = hasCrownHat
        ? [
            [0, 0.38, 0.21, 0.95, 0],
            [-0.17, 0.36, 0.15, 0.75, 0.4],
            [0.17, 0.36, 0.15, 0.75, -0.4],
          ]
        : [
            [0, 0.5, 0.05, 0.25, 0],
            [-0.12, 0.47, 0.06, 0.2, 0.45],
            [0.12, 0.47, 0.06, 0.2, -0.45],
            [-0.08, 0.48, -0.12, -0.35, 0.25],
            [0.08, 0.48, -0.12, -0.35, -0.25],
            [0, 0.44, 0.19, 0.85, 0],
          ];
      offsets.forEach(([sx, sy, sz, rx, rz]) => {
        const sp = new THREE.Mesh(spikeGeo, matHair);
        sp.position.set(sx, sy, sz);
        sp.rotation.set(rx, 0, rz);
        sp.castShadow = castShadow;
        headGroup.add(sp);
      });
    } else if (hairStyle === 'bob') {
      const sideGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.34, 0.24));
      const sL = new THREE.Mesh(sideGeo, matHair);
      sL.position.set(-0.22, 0.16, -0.02);
      const sR = new THREE.Mesh(sideGeo, matHair);
      sR.position.set(0.22, 0.16, -0.02);
      const lowerBack = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.47, 0.2, 0.14)),
        matHair
      );
      lowerBack.position.set(0, 0.06, -0.18);
      headGroup.add(sL, sR, lowerBack);
    } else if (hairStyle === 'ponytail') {
      const tie = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.055, 0.02, 8, 12)), matAccent);
      tie.position.set(0, 0.3, -0.27);
      const tail = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.09, 0.42, 10)),
        matHair
      );
      tail.position.set(0, 0.13, -0.33);
      tail.rotation.x = Math.PI + 0.28;
      tail.castShadow = castShadow;
      headGroup.add(tie, tail);
    } else if (hairStyle === 'long') {
      const longDrape = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.46, 0.48, 0.15)),
        matHair
      );
      longDrape.position.set(0, 0.02, -0.19);
      longDrape.castShadow = castShadow;
      const sideLockGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.38, 0.11));
      const slL = new THREE.Mesh(sideLockGeo, matHair);
      slL.position.set(-0.225, 0.11, 0.04);
      const slR = new THREE.Mesh(sideLockGeo, matHair);
      slR.position.set(0.225, 0.11, 0.04);
      headGroup.add(longDrape, slL, slR);
    }
  }

  // --- Head Accessories ---
  if (headAccessory === 'cap') {
    const capDome = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.278, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.48)),
      matAccent
    );
    capDome.position.set(0, 0.27, 0);
    const brim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.32, 0.032, 0.22)),
      matAccent
    );
    brim.position.set(0, 0.36, 0.24);
    brim.rotation.x = 0.08;
    const button = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.032, 8, 8)), matWhite);
    button.position.set(0, 0.55, 0);
    headGroup.add(capDome, brim, button);
  } else if (headAccessory === 'headband') {
    const band = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.268, 0.026, 8, 22, Math.PI * 1.15)),
      matAccent
    );
    band.position.set(0, 0.26, 0.04);
    band.rotation.z = -Math.PI * 0.075;
    headGroup.add(band);
  } else if (headAccessory === 'ribbon') {
    const bowGroup = new THREE.Group();
    bowGroup.position.set(0.18, 0.42, 0.05);
    bowGroup.rotation.z = -0.35;
    const loopGeo = trackGeo(new THREE.ConeGeometry(0.055, 0.12, 8));
    const l1 = new THREE.Mesh(loopGeo, matAccent);
    l1.rotation.z = Math.PI / 2;
    l1.position.x = -0.05;
    const l2 = new THREE.Mesh(loopGeo, matAccent);
    l2.rotation.z = -Math.PI / 2;
    l2.position.x = 0.05;
    const knot = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.032, 8, 8)), matTrim);
    bowGroup.add(l1, l2, knot);
    headGroup.add(bowGroup);
  } else if (headAccessory === 'peci') {
    const peciBody = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.34, 0.15, 0.4)),
      matDark
    );
    peciBody.position.set(0, 0.48, 0);
    peciBody.castShadow = castShadow;
    const goldEdge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.348, 0.024, 0.408)),
      matTrim
    );
    goldEdge.position.set(0, 0.415, 0);
    headGroup.add(peciBody, goldEdge);
  } else if (headAccessory === 'brooch') {
    const isHijabStyle = hairStyle === 'hijab' || hairStyle === 'hijab_shawl';
    const broochGroup = new THREE.Group();
    if (isHijabStyle) {
      broochGroup.position.set(0.11, 0.35, 0.155);
      torso.add(broochGroup);
    } else {
      broochGroup.position.set(0.22, 0.34, 0.11);
      broochGroup.rotation.y = 0.5;
      headGroup.add(broochGroup);
    }
    const jewel = new THREE.Mesh(
      trackGeo(new THREE.OctahedronGeometry(0.036, 0)),
      matAccent
    );
    const halo = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.04, 0.01, 6, 12)),
      matTrim
    );
    halo.position.z = -0.005;
    broochGroup.add(jewel, halo);
  }

  return {
    root,
    bodyPivot,
    hips,
    torso,
    headGroup,
    legL,
    legR,
    armL,
    armR,
    shadowDisc,
    selfRing,
    appearanceKey: getAppearanceKey(input),
    dispose: () => {
      ownedGeos.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
    },
  };
}

export function animateCharacterRig(
  rig: CharacterRig3D,
  state: {
    moving: boolean;
    sprinting: boolean;
    sitting: boolean;
    jumpOffset: number;
    walkPhase: number;
  },
  timeSec: number
): void {
  const jumpHeight = Math.max(0, (state.jumpOffset || 0) * 0.036);
  const sitDrop = state.sitting ? -0.16 : 0;

  // Keep ground shadow pinned to ground while scaling gently with jump height
  const shadowScale = Math.max(0.55, 1 - jumpHeight * 0.28);
  rig.shadowDisc.scale.set(shadowScale, shadowScale, shadowScale);

  if (state.sitting) {
    rig.bodyPivot.position.y = sitDrop + jumpHeight;
    rig.legL.rotation.x = -Math.PI * 0.42;
    rig.legR.rotation.x = -Math.PI * 0.42;
    rig.armL.rotation.x = -0.35;
    rig.armR.rotation.x = -0.35;
    rig.torso.rotation.x = 0.04;
    rig.headGroup.rotation.y = Math.sin(timeSec * 1.1) * 0.06;
    return;
  }

  if (state.moving) {
    const stride = Math.sin(state.walkPhase);
    const bounce = Math.abs(Math.cos(state.walkPhase)) * (state.sprinting ? 0.07 : 0.04);
    const amp = state.sprinting ? 0.72 : 0.48;
    rig.bodyPivot.position.y = bounce + jumpHeight;
    rig.legL.rotation.x = stride * amp;
    rig.legR.rotation.x = -stride * amp;
    rig.armL.rotation.x = -stride * amp * 0.85;
    rig.armR.rotation.x = stride * amp * 0.85;
    rig.torso.rotation.x = state.sprinting ? 0.14 : 0.05;
    rig.headGroup.rotation.y = 0;
  } else {
    const breathe = Math.sin(timeSec * 2.3) * 0.015;
    rig.bodyPivot.position.y = breathe + jumpHeight;
    rig.legL.rotation.x = 0;
    rig.legR.rotation.x = 0;
    rig.armL.rotation.x = Math.sin(timeSec * 2.1) * 0.04;
    rig.armR.rotation.x = -Math.sin(timeSec * 2.1) * 0.04;
    rig.torso.rotation.x = 0;
    rig.headGroup.rotation.y = Math.sin(timeSec * 0.9) * 0.05;
  }

  if (jumpHeight > 0.05) {
    rig.armL.rotation.x = -0.45;
    rig.armR.rotation.x = -0.45;
  }
}
