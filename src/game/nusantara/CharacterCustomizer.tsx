import React, { useEffect, useRef, useState } from 'react';
import { Footprints, RotateCcw, RotateCw } from 'lucide-react';
import * as THREE from 'three';
import type {
  BagStyle,
  EyeStyle,
  GlassesStyle,
  HairStyle,
  HeadAccessory,
  PlayerRole,
  ShoeStyle,
} from './schoolMap';
import {
  animateCharacterRig,
  buildCharacterRig3D,
  type CharacterRig3D,
} from './three/character3d';
import { createStudioRenderer, detectSoftwareGl, scheduleNextFrame } from './three/glUtils';
import type { CharacterConfig } from './types';

export const ROLES: { value: PlayerRole; label: string; uniform: string }[] = [
  { value: 'sma', label: 'Siswa SMA', uniform: 'Putih Abu-Abu' },
  { value: 'smp', label: 'Siswa SMP', uniform: 'Putih Biru' },
  { value: 'osis', label: 'Pengurus OSIS', uniform: 'Jas Almamater' },
  { value: 'guru', label: 'Guru', uniform: 'Seragam Batik' },
];

export const CHARACTER_STYLES: { value: HairStyle; label: string; desc: string }[] = [
  { value: 'short', label: 'Pendek Rapi', desc: 'Celana seragam' },
  { value: 'spiky', label: 'Pendek Spiky', desc: 'Celana · Dinamis' },
  { value: 'bob', label: 'Rambut Bob', desc: 'Rok · Sebahu' },
  { value: 'ponytail', label: 'Kuncir Kuda', desc: 'Rok · Sporty' },
  { value: 'long', label: 'Rambut Panjang', desc: 'Rok · Terurai' },
  { value: 'hijab', label: 'Hijab Sekolah', desc: 'Rok · Klasik' },
  { value: 'hijab_shawl', label: 'Hijab Pashmina', desc: 'Rok · Lilit' },
];

export const EYE_STYLES: { value: EyeStyle; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'cheerful', label: 'Ceria' },
  { value: 'cool', label: 'Tenang' },
  { value: 'focused', label: 'Fokus' },
];

export const GLASSES_STYLES: { value: GlassesStyle; label: string }[] = [
  { value: 'none', label: 'Tanpa' },
  { value: 'round', label: 'Bulat' },
  { value: 'square', label: 'Kotak' },
  { value: 'shades', label: 'Hitam' },
];

export const HEAD_ACCESSORIES: { value: HeadAccessory; label: string }[] = [
  { value: 'none', label: 'Tanpa' },
  { value: 'cap', label: 'Topi' },
  { value: 'headband', label: 'Bando' },
  { value: 'ribbon', label: 'Pita' },
  { value: 'peci', label: 'Peci' },
  { value: 'brooch', label: 'Bros' },
];

export const BAG_STYLES: { value: BagStyle; label: string }[] = [
  { value: 'none', label: 'Tanpa' },
  { value: 'backpack', label: 'Ransel' },
  { value: 'sling', label: 'Selempang' },
  { value: 'tote', label: 'Totebag' },
];

export const SHOE_STYLES: { value: ShoeStyle; label: string }[] = [
  { value: 'sneakers', label: 'Sneakers' },
  { value: 'loafers', label: 'Pantofel' },
  { value: 'sport', label: 'Sport' },
];

export const HAIR_COLORS = [
  { hex: '#1e293b', label: 'Hitam' },
  { hex: '#451a03', label: 'Cokelat Tua' },
  { hex: '#9a3412', label: 'Cokelat' },
  { hex: '#ca8a04', label: 'Pirang' },
  { hex: '#be185d', label: 'Merah Muda' },
  { hex: '#0284c7', label: 'Biru' },
];

export const HIJAB_COLORS = [
  { hex: '#f8fafc', label: 'Putih Sekolah' },
  { hex: '#1e293b', label: 'Hitam' },
  { hex: '#1e3a8a', label: 'Biru Dongker' },
  { hex: '#78350f', label: 'Cokelat Pramuka' },
  { hex: '#059669', label: 'Hijau Sage' },
  { hex: '#9f1239', label: 'Maroon' },
  { hex: '#be185d', label: 'Dusty Pink' },
  { hex: '#fde68a', label: 'Krem' },
];

export const SKIN_COLORS = [
  { hex: '#fde6c4', label: 'Cerah' },
  { hex: '#f6d198', label: 'Kuning Langsat' },
  { hex: '#dba670', label: 'Sawo Matang' },
  { hex: '#a86b3e', label: 'Gelap' },
];

export const ACCENT_COLORS = [
  { hex: '#0ea5e9', label: 'Biru Langit' },
  { hex: '#10b981', label: 'Zamrud' },
  { hex: '#f59e0b', label: 'Kuning Emas' },
  { hex: '#e11d48', label: 'Merah Mawar' },
  { hex: '#8b5cf6', label: 'Ungu Violet' },
  { hex: '#334155', label: 'Abu Slate' },
];

export const DEFAULT_CHARACTER_CONFIG: CharacterConfig = {
  role: 'sma',
  hairStyle: 'short',
  hairColor: '#1e293b',
  skinColor: '#f6d198',
  eyeStyle: 'normal',
  glasses: 'none',
  headAccessory: 'none',
  bagStyle: 'backpack',
  shoeStyle: 'sneakers',
  accentColor: '#0ea5e9',
};

export function sanitizeCharacterConfig(raw?: Partial<CharacterConfig> | null): CharacterConfig {
  const role: PlayerRole =
    raw?.role && ROLES.some((r) => r.value === raw.role) ? raw.role : DEFAULT_CHARACTER_CONFIG.role;
  const hairStyle: HairStyle =
    raw?.hairStyle && CHARACTER_STYLES.some((s) => s.value === raw.hairStyle)
      ? raw.hairStyle
      : DEFAULT_CHARACTER_CONFIG.hairStyle;
  const isHijab = hairStyle === 'hijab' || hairStyle === 'hijab_shawl';
  const defaultHair = isHijab ? '#f8fafc' : '#1e293b';
  const hairColor =
    raw?.hairColor && /^#[0-9a-fA-F]{6}$/.test(raw.hairColor) ? raw.hairColor : defaultHair;
  const skinColor =
    raw?.skinColor && /^#[0-9a-fA-F]{6}$/.test(raw.skinColor)
      ? raw.skinColor
      : DEFAULT_CHARACTER_CONFIG.skinColor;
  const eyeStyle: EyeStyle =
    raw?.eyeStyle && EYE_STYLES.some((e) => e.value === raw.eyeStyle)
      ? raw.eyeStyle
      : DEFAULT_CHARACTER_CONFIG.eyeStyle;
  const glasses: GlassesStyle =
    raw?.glasses && GLASSES_STYLES.some((g) => g.value === raw.glasses)
      ? raw.glasses
      : DEFAULT_CHARACTER_CONFIG.glasses;
  const headAccessory: HeadAccessory =
    raw?.headAccessory && HEAD_ACCESSORIES.some((a) => a.value === raw.headAccessory)
      ? raw.headAccessory
      : DEFAULT_CHARACTER_CONFIG.headAccessory;
  const bagStyle: BagStyle =
    raw?.bagStyle && BAG_STYLES.some((b) => b.value === raw.bagStyle)
      ? raw.bagStyle
      : DEFAULT_CHARACTER_CONFIG.bagStyle;
  const shoeStyle: ShoeStyle =
    raw?.shoeStyle && SHOE_STYLES.some((s) => s.value === raw.shoeStyle)
      ? raw.shoeStyle
      : DEFAULT_CHARACTER_CONFIG.shoeStyle;
  const accentColor =
    raw?.accentColor && /^#[0-9a-fA-F]{6}$/.test(raw.accentColor)
      ? raw.accentColor
      : DEFAULT_CHARACTER_CONFIG.accentColor;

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

interface CharacterPreviewProps {
  name: string;
  config: CharacterConfig;
}

export const CharacterPreview: React.FC<CharacterPreviewProps> = ({ name, config }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rigRef = useRef<CharacterRig3D | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const yawRef = useRef(0.58);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const [walking, setWalking] = useState(true);
  const walkingRef = useRef(walking);
  walkingRef.current = walking;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'block w-full h-full cursor-grab active:cursor-grabbing';
    canvas.style.touchAction = 'none';
    mount.innerHTML = '';
    mount.appendChild(canvas);

    const isSoftwareGl = detectSoftwareGl();
    const renderer = createStudioRenderer(canvas, isSoftwareGl);
    renderer.setSize(136, 152, false);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#172336');
    sceneRef.current = scene;

    const hemi = new THREE.HemisphereLight(0xf0f9ff, 0x334155, 1.25);
    const key = new THREE.DirectionalLight(0xfffbeb, 1.95);
    key.position.set(2.5, 4.2, 3.2);
    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.15);
    rim.position.set(-2.5, 2.8, -2.5);
    scene.add(hemi, key, rim);

    // Subtle studio turntable pedestal + sky accent ring
    const pedGeo = new THREE.CylinderGeometry(0.56, 0.62, 0.08, 24);
    const pedMat = new THREE.MeshStandardMaterial({
      color: 0x26354d,
      roughness: 0.45,
      metalness: 0.35,
    });
    const ped = new THREE.Mesh(pedGeo, pedMat);
    ped.position.y = -0.04;
    const pedRingGeo = new THREE.RingGeometry(0.5, 0.55, 28);
    pedRingGeo.rotateX(-Math.PI / 2);
    const pedRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65,
    });
    const pedRing = new THREE.Mesh(pedRingGeo, pedRingMat);
    pedRing.position.y = 0.004;
    scene.add(ped, pedRing);

    // Isometric orthographic preview camera
    const cam = new THREE.OrthographicCamera(-0.92, 0.92, 1.04, -1.04, 0.1, 20);
    cam.position.set(0, 1.55, 3.2);
    cam.lookAt(0, 0.78, 0);

    const initialRig = buildCharacterRig3D(config, { isSelf: false, castShadow: false });
    scene.add(initialRig.root);
    rigRef.current = initialRig;

    let cancelFrame: () => void = () => {};
    let disposed = false;
    let walkPhase = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const rig = rigRef.current;
      if (rig) {
        if (!dragRef.current.active) {
          yawRef.current += 0.35 * dt;
        }
        rig.bodyPivot.rotation.y = yawRef.current;
        if (walkingRef.current) {
          walkPhase += 6.8 * dt;
        }
        animateCharacterRig(
          rig,
          {
            moving: walkingRef.current,
            sprinting: false,
            sitting: false,
            jumpOffset: 0,
            walkPhase,
          },
          now / 1000
        );
      }
      renderer.render(scene, cam);
      cancelFrame = scheduleNextFrame(renderer, isSoftwareGl, tick);
    };

    cancelFrame = scheduleNextFrame(renderer, isSoftwareGl, tick);

    return () => {
      disposed = true;
      cancelFrame();
      if (rigRef.current) {
        scene.remove(rigRef.current.root);
        rigRef.current.dispose();
        rigRef.current = null;
      }
      pedGeo.dispose();
      pedMat.dispose();
      pedRingGeo.dispose();
      pedRingMat.dispose();
      renderer.dispose();
      sceneRef.current = null;
      mount.innerHTML = '';
    };
  }, []);

  // Hot-swap 3D rig inside existing WebGL scene whenever customization changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (rigRef.current) {
      scene.remove(rigRef.current.root);
      rigRef.current.dispose();
    }
    const nextRig = buildCharacterRig3D(config, { isSelf: false, castShadow: false });
    nextRig.bodyPivot.rotation.y = yawRef.current;
    scene.add(nextRig.root);
    rigRef.current = nextRig;
  }, [
    config.role,
    config.hairStyle,
    config.hairColor,
    config.skinColor,
    config.eyeStyle,
    config.glasses,
    config.headAccessory,
    config.bagStyle,
    config.shoeStyle,
    config.accentColor,
  ]);

  return (
    <div className="shrink-0 bg-slate-950 border border-slate-800 rounded-xl p-2 flex flex-col items-center w-[152px]">
      <div
        ref={mountRef}
        className="w-[136px] h-[152px] rounded-lg overflow-hidden bg-slate-900"
        onPointerDown={(e) => {
          dragRef.current = { active: true, lastX: e.clientX };
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.lastX;
          dragRef.current.lastX = e.clientX;
          yawRef.current += dx * 0.015;
        }}
        onPointerUp={() => {
          dragRef.current.active = false;
        }}
        onPointerCancel={() => {
          dragRef.current.active = false;
        }}
        title="Geser untuk memutar karakter 3D"
      />
      <div className="w-full flex items-center justify-between gap-1 mt-1.5">
        <button
          type="button"
          onClick={() => {
            yawRef.current -= Math.PI / 4;
          }}
          className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 cursor-pointer"
          aria-label="Putar kiri"
          title="Putar kiri"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setWalking((v) => !v)}
          className={`flex-1 inline-flex items-center justify-center gap-1 py-1 px-1.5 rounded-md text-[10px] font-semibold border cursor-pointer ${
            walking
              ? 'bg-sky-600/25 border-sky-500/60 text-sky-200'
              : 'bg-slate-900 border-slate-800 text-slate-400'
          }`}
          title="Ubah pose berdiri/berjalan"
        >
          <Footprints className="w-3 h-3" />
          <span>{walking ? 'Jalan' : 'Diam'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            yawRef.current += Math.PI / 4;
          }}
          className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 cursor-pointer"
          aria-label="Putar kanan"
          title="Putar kanan"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>
      </div>
      <span className="text-[11px] text-slate-300 font-medium mt-1 truncate max-w-full">
        {name.trim() || 'Siswa'} · 3D
      </span>
    </div>
  );
};

interface CharacterCustomizerFieldsProps {
  value: CharacterConfig;
  onChange: (next: CharacterConfig) => void;
}

type CustomizerTab = 'hair' | 'uniform' | 'face' | 'gear';

export const CharacterCustomizerFields: React.FC<CharacterCustomizerFieldsProps> = ({
  value,
  onChange,
}) => {
  const [tab, setTab] = useState<CustomizerTab>('hair');
  const isHijab = value.hairStyle === 'hijab' || value.hairStyle === 'hijab_shawl';
  const colorOptions = isHijab ? HIJAB_COLORS : HAIR_COLORS;

  const handleSelectStyle = (nextStyle: HairStyle) => {
    const nextIsHijab = nextStyle === 'hijab' || nextStyle === 'hijab_shawl';
    let nextHairColor = value.hairColor;
    if (nextIsHijab && !HIJAB_COLORS.some((c) => c.hex === nextHairColor)) {
      nextHairColor = '#f8fafc';
    } else if (!nextIsHijab && !HAIR_COLORS.some((c) => c.hex === nextHairColor)) {
      nextHairColor = '#1e293b';
    }
    onChange({
      ...value,
      hairStyle: nextStyle,
      hairColor: nextHairColor,
    });
  };

  const tabs: { id: CustomizerTab; label: string }[] = [
    { id: 'hair', label: 'Rambut & Hijab' },
    { id: 'uniform', label: 'Seragam & Kulit' },
    { id: 'face', label: 'Ekspresi & Kacamata' },
    { id: 'gear', label: 'Aksesori & Tas' },
  ];

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] cursor-pointer ${
                active
                  ? 'bg-sky-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'hair' && (
        <div className="space-y-3.5">
          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Gaya Rambut &amp; Hijab 3D
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {CHARACTER_STYLES.map((st) => {
                const active = value.hairStyle === st.value;
                return (
                  <button
                    key={st.value}
                    type="button"
                    onClick={() => handleSelectStyle(st.value)}
                    className={`text-left px-3 py-2 rounded-lg border transition-colors min-h-[44px] cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400 text-slate-50'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs sm:text-sm font-semibold leading-tight">{st.label}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">{st.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              {isHijab ? 'Warna Kerudung' : 'Warna Rambut'}
            </span>
            <div className="flex flex-wrap gap-2">
              {colorOptions.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.label}
                  aria-label={`${isHijab ? 'Kerudung' : 'Rambut'} ${c.label}`}
                  onClick={() => onChange({ ...value, hairColor: c.hex })}
                  className={`w-9 h-9 rounded-lg border-2 transition-transform cursor-pointer ${
                    value.hairColor === c.hex
                      ? 'border-sky-400 scale-110'
                      : 'border-slate-700 hover:scale-105'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'uniform' && (
        <div className="space-y-3.5">
          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Peran dan Seragam
            </span>
            <div className="grid grid-cols-2 gap-2">
              {ROLES.map((r) => {
                const active = value.role === r.value;
                return (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => onChange({ ...value, role: r.value })}
                    className={`text-left px-3 py-2 rounded-lg border transition-colors min-h-[44px] cursor-pointer ${
                      active
                        ? 'bg-sky-500/15 border-sky-500 text-slate-50'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="text-sm font-semibold whitespace-nowrap">{r.label}</div>
                    <div className="text-xs text-slate-400 whitespace-nowrap">{r.uniform}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Warna Kulit
            </span>
            <div className="flex flex-wrap gap-2.5">
              {SKIN_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.label}
                  aria-label={`Kulit ${c.label}`}
                  onClick={() => onChange({ ...value, skinColor: c.hex })}
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer min-h-[40px] ${
                    value.skinColor === c.hex
                      ? 'border-sky-400 bg-sky-500/15 text-slate-50'
                      : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded-sm border border-slate-600 shrink-0"
                    style={{ backgroundColor: c.hex }}
                  />
                  <span>{c.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'face' && (
        <div className="space-y-3.5">
          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Ekspresi Wajah
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {EYE_STYLES.map((e) => {
                const active = value.eyeStyle === e.value;
                return (
                  <button
                    key={e.value}
                    type="button"
                    onClick={() => onChange({ ...value, eyeStyle: e.value })}
                    className={`px-3 py-2 rounded-lg border text-xs sm:text-sm font-semibold min-h-[42px] cursor-pointer ${
                      active
                        ? 'bg-sky-500/15 border-sky-400 text-slate-50'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {e.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Kacamata 3D
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {GLASSES_STYLES.map((g) => {
                const active = value.glasses === g.value;
                return (
                  <button
                    key={g.value}
                    type="button"
                    onClick={() => onChange({ ...value, glasses: g.value })}
                    className={`px-3 py-2 rounded-lg border text-xs sm:text-sm font-semibold min-h-[42px] cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400 text-slate-50'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {g.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'gear' && (
        <div className="space-y-3.5">
          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Aksesori Kepala &amp; Bros
            </span>
            <div className="grid grid-cols-3 gap-2">
              {HEAD_ACCESSORIES.map((a) => {
                const active = value.headAccessory === a.value;
                return (
                  <button
                    key={a.value}
                    type="button"
                    onClick={() => onChange({ ...value, headAccessory: a.value })}
                    className={`px-3 py-2 rounded-lg border text-xs sm:text-sm font-semibold min-h-[40px] cursor-pointer ${
                      active
                        ? 'bg-sky-500/15 border-sky-400 text-slate-50'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {a.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Tas Sekolah
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {BAG_STYLES.map((b) => {
                  const active = value.bagStyle === b.value;
                  return (
                    <button
                      key={b.value}
                      type="button"
                      onClick={() => onChange({ ...value, bagStyle: b.value })}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-semibold min-h-[40px] cursor-pointer ${
                        active
                          ? 'bg-emerald-500/15 border-emerald-400 text-slate-50'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {b.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Model Sepatu
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {SHOE_STYLES.map((s) => {
                  const active = value.shoeStyle === s.value;
                  return (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => onChange({ ...value, shoeStyle: s.value })}
                      className={`px-2 py-2 rounded-lg border text-xs font-semibold min-h-[40px] cursor-pointer ${
                        active
                          ? 'bg-sky-500/15 border-sky-400 text-slate-50'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Warna Aksen (Tas, Aksesori &amp; Sepatu)
            </span>
            <div className="flex flex-wrap gap-2">
              {ACCENT_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.label}
                  aria-label={`Aksen ${c.label}`}
                  onClick={() => onChange({ ...value, accentColor: c.hex })}
                  className={`w-8 h-8 rounded-lg border-2 transition-transform cursor-pointer ${
                    value.accentColor === c.hex
                      ? 'border-white scale-110'
                      : 'border-slate-700 hover:scale-105'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
