import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { ChatBubble, EmoteEffect, MoveTarget, RenderPlayer, WorldEffect } from '../isoRenderer';
import { renderMinimap } from '../isoRenderer';
import { MAP_SIZE, type SchoolMapData, type SchoolPhase } from '../schoolMap';
import { type CharacterRig3D, animateCharacterRig, buildCharacterRig3D, getAppearanceKey } from './character3d';
import { buildCampus3D } from './campus3d';
import { createStudioRenderer, detectSoftwareGl, scheduleNextFrame, setupRoomEnvironment } from './glUtils';
import { directionToYaw, getCameraAzimuth, lerpAngle } from './isoMath';

import type { SoccerBallSnapshot } from '../types';

interface NusantaraViewport3DProps {
  schoolMap: SchoolMapData;
  playersRef: React.MutableRefObject<Record<string, RenderPlayer>>;
  selfIdRef: React.MutableRefObject<string | null>;
  chatBubblesRef: React.MutableRefObject<Record<string, ChatBubble>>;
  emotesRef: React.MutableRefObject<Record<string, EmoteEffect>>;
  worldEffectsRef: React.MutableRefObject<WorldEffect[]>;
  moveTargetRef: React.MutableRefObject<MoveTarget | null>;
  soccerBallRef: React.MutableRefObject<SoccerBallSnapshot | null>;
  phaseRef: React.MutableRefObject<SchoolPhase>;
  zoomRef: React.MutableRefObject<number>;
  quarterTurnsRef: React.MutableRefObject<number>;
  minimapRef: React.RefObject<HTMLCanvasElement | null>;
  gameState: 'TITLE_MENU' | 'PLAYING';
  onGroundClick: (wx: number, wy: number) => void;
  onWheelZoom: (delta: number) => void;
  onSimulateStep: (dt: number, now: number) => void;
}

interface ProjectedTagPoolItem {
  container: HTMLDivElement;
  emoteEl: HTMLDivElement;
  bubbleEl: HTMLDivElement;
  badgeEl: HTMLDivElement;
}

export const NusantaraViewport3D: React.FC<NusantaraViewport3DProps> = ({
  schoolMap,
  playersRef,
  selfIdRef,
  chatBubblesRef,
  emotesRef,
  worldEffectsRef,
  moveTargetRef,
  soccerBallRef,
  phaseRef,
  zoomRef,
  quarterTurnsRef,
  minimapRef,
  gameState,
  onGroundClick,
  onWheelZoom,
  onSimulateStep,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelsLayerRef = useRef<HTMLDivElement | null>(null);

  const propsRef = useRef({
    gameState,
    onGroundClick,
    onWheelZoom,
    onSimulateStep,
  });
  propsRef.current = { gameState, onGroundClick, onWheelZoom, onSimulateStep };

  useEffect(() => {
    const mount = mountRef.current;
    const labelsLayer = labelsLayerRef.current;
    if (!mount || !labelsLayer) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'block w-full h-full cursor-crosshair';
    canvas.style.touchAction = 'none';
    mount.innerHTML = '';
    mount.appendChild(canvas);

    const isSoftwareGl = detectSoftwareGl();
    const renderer = createStudioRenderer(canvas, isSoftwareGl);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#cbe7f8');
    scene.fog = new THREE.FogExp2('#cbe7f8', 0.0115);

    const disposeEnv = setupRoomEnvironment(renderer, scene);

    // Lighting: warm directional sun + cool atmospheric hemisphere fill
    const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 0.78);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 2.15);
    sunLight.position.set(28, 34, 24);
    if (!isSoftwareGl) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(1024, 1024);
      sunLight.shadow.camera.near = 2;
      sunLight.shadow.camera.far = 110;
      sunLight.shadow.camera.left = -32;
      sunLight.shadow.camera.right = 32;
      sunLight.shadow.camera.top = 32;
      sunLight.shadow.camera.bottom = -32;
      sunLight.shadow.bias = -0.0008;
    }
    scene.add(sunLight);
    scene.add(sunLight.target);

    const campus = buildCampus3D(schoolMap, !isSoftwareGl);
    scene.add(campus.group);

    // Orthographic Isometric Camera
    const baseOrthoSize = 7.2;
    const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 175);
    const camLook = new THREE.Vector3(22, 0.65, 25);
    let currentAzimuth = getCameraAzimuth(quarterTurnsRef.current);

    const updateCameraFrustum = (w: number, h: number) => {
      const aspect = Math.max(0.4, w / Math.max(1, h));
      const halfH = baseOrthoSize / Math.max(0.65, zoomRef.current);
      const halfW = halfH * aspect;
      camera.left = -halfW;
      camera.right = halfW;
      camera.top = halfH;
      camera.bottom = -halfH;
      camera.updateProjectionMatrix();
    };

    const syncSize = () => {
      const w = mount.clientWidth || window.innerWidth;
      const h = mount.clientHeight || window.innerHeight;
      renderer.setSize(w, h, false);
      updateCameraFrustum(w, h);
    };
    syncSize();

    const ro = new ResizeObserver(syncSize);
    ro.observe(mount);

    // Raycaster for ground-plane click-to-move
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.02);
    const hitPoint = new THREE.Vector3();

    const handlePointerClick = (e: MouseEvent) => {
      if (propsRef.current.gameState !== 'PLAYING') return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      if (raycaster.ray.intersectPlane(groundPlane, hitPoint)) {
        propsRef.current.onGroundClick(hitPoint.x, hitPoint.z);
      }
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.08 : 0.08;
      propsRef.current.onWheelZoom(delta);
    };

    canvas.addEventListener('click', handlePointerClick);
    canvas.addEventListener('wheel', handleWheel, { passive: false });

    // Character Rig Registry & Floating DOM Name Tag Pool
    const rigs = new Map<
      string,
      {
        rig: CharacterRig3D;
        yaw: number;
        lastWx: number;
        lastWy: number;
      }
    >();
    const tagPool = new Map<string, ProjectedTagPoolItem>();

    const getOrCreateTag = (player: RenderPlayer, isSelf: boolean): ProjectedTagPoolItem => {
      const existing = tagPool.get(player.id);
      if (existing) {
        existing.container.style.display = 'block';
        return existing;
      }
      const container = document.createElement('div');
      container.className = 'absolute left-0 top-0 -translate-x-1/2 -translate-y-full pointer-events-none select-none flex flex-col items-center';
      container.style.willChange = 'transform';

      const emoteEl = document.createElement('div');
      emoteEl.className = 'text-xl leading-none mb-0.5 drop-shadow';
      emoteEl.style.display = 'none';

      const bubbleEl = document.createElement('div');
      bubbleEl.className =
        'max-w-[180px] px-2.5 py-1 mb-1 rounded-lg bg-slate-900/95 text-slate-50 border border-slate-600/80 text-[11px] font-medium leading-tight text-center shadow-lg break-words';
      bubbleEl.style.display = 'none';

      const badgeEl = document.createElement('div');
      badgeEl.className = isSelf
        ? 'px-2 py-0.5 rounded-md bg-sky-600/95 text-white border border-sky-300/70 text-[11px] font-bold whitespace-nowrap shadow'
        : 'px-2 py-0.5 rounded-md bg-slate-900/90 text-slate-100 border border-slate-700/80 text-[11px] font-semibold whitespace-nowrap shadow';

      container.append(emoteEl, bubbleEl, badgeEl);
      labelsLayer.appendChild(container);

      const item = { container, emoteEl, bubbleEl, badgeEl };
      tagPool.set(player.id, item);
      return item;
    };

    // Pre-allocated vectors for zero-GC animation loop
    const projVec = new THREE.Vector3();
    const bgDay = new THREE.Color('#cbe7f8');
    const bgRecess = new THREE.Color('#fef3c7');
    const bgExtra = new THREE.Color('#fed7aa');
    const targetSky = new THREE.Color();

    let lastTime = performance.now();
    let cancelNextFrame: () => void = () => {};
    let disposed = false;

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const timeSec = now / 1000;

      // 1. Run player movement, physics & multiplayer interpolation
      propsRef.current.onSimulateStep(dt, now);

      const width = mount.clientWidth || window.innerWidth;
      const height = mount.clientHeight || window.innerHeight;
      updateCameraFrustum(width, height);

      // 2. Smooth Isometric Camera Follow & 90° Rotation
      const targetAzimuth = getCameraAzimuth(quarterTurnsRef.current);
      currentAzimuth = lerpAngle(currentAzimuth, targetAzimuth, Math.min(1, 10 * dt));

      const selfId = selfIdRef.current;
      const me = selfId ? playersRef.current[selfId] : null;
      if (me && propsRef.current.gameState === 'PLAYING') {
        const followAlpha = Math.min(1, 9 * dt);
        camLook.x += (me.renderWx - camLook.x) * followAlpha;
        camLook.z += (me.renderWy - camLook.z) * followAlpha;
      } else {
        // Scenic live campus tour behind Title / Character Customizer screen
        const tourX = 26.5 + Math.sin(timeSec * 0.2) * 8.2;
        const tourZ = 22.0 + Math.cos(timeSec * 0.16) * 7.5;
        camLook.x += (tourX - camLook.x) * Math.min(1, 3 * dt);
        camLook.z += (tourZ - camLook.z) * Math.min(1, 3 * dt);
      }

      const camDist = 28;
      camera.position.set(
        camLook.x + Math.sin(currentAzimuth) * camDist,
        camDist * 0.82,
        camLook.z + Math.cos(currentAzimuth) * camDist
      );
      camera.lookAt(camLook);

      if (!isSoftwareGl) {
        sunLight.position.set(camLook.x + 14, 24, camLook.z + 10);
        sunLight.target.position.copy(camLook);
        sunLight.target.updateMatrixWorld();
      }

      // Subtle phase atmosphere sky & fog shift
      const phaseId = phaseRef.current.id;
      targetSky.copy(phaseId === 'recess' ? bgRecess : phaseId === 'extracurricular' ? bgExtra : bgDay);
      if (scene.background instanceof THREE.Color) {
        scene.background.lerp(targetSky, Math.min(1, 1.5 * dt));
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.copy(scene.background as THREE.Color);
      }

      // 3. Sync 3D Player Rigs & Projected Floating Name/Chat Tags
      const activePlayers = playersRef.current;
      const activeIds = new Set(Object.keys(activePlayers));

      // Remove disconnected player rigs & tags
      for (const [pid, entry] of rigs.entries()) {
        if (!activeIds.has(pid)) {
          scene.remove(entry.rig.root);
          entry.rig.dispose();
          rigs.delete(pid);
        }
      }
      for (const [pid, item] of tagPool.entries()) {
        if (!activeIds.has(pid)) {
          item.container.remove();
          tagPool.delete(pid);
        }
      }

      Object.values(activePlayers).forEach((pl) => {
        const isSelf = pl.id === selfId;
        const key = getAppearanceKey(pl);
        let entry = rigs.get(pl.id);
        if (!entry || entry.rig.appearanceKey !== key) {
          if (entry) {
            scene.remove(entry.rig.root);
            entry.rig.dispose();
          }
          const newRig = buildCharacterRig3D(pl, { isSelf, castShadow: !isSoftwareGl });
          scene.add(newRig.root);
          entry = {
            rig: newRig,
            yaw: entry?.yaw ?? directionToYaw(pl.dir),
            lastWx: pl.renderWx,
            lastWy: pl.renderWy,
          };
          rigs.set(pl.id, entry);
        }

        const floorLift = schoolMap.floor[Math.floor(pl.renderWy)]?.[Math.floor(pl.renderWx)] === 'grass' ? 0 : 0.04;
        entry.rig.root.position.set(pl.renderWx, floorLift, pl.renderWy);

        const dvx = pl.renderWx - entry.lastWx;
        const dvy = pl.renderWy - entry.lastWy;
        entry.lastWx = pl.renderWx;
        entry.lastWy = pl.renderWy;

        const targetYaw =
          pl.moving && Math.hypot(dvx, dvy) > 0.002
            ? Math.atan2(dvx, dvy)
            : directionToYaw(pl.dir);
        entry.yaw = lerpAngle(entry.yaw, targetYaw, Math.min(1, 14 * dt));
        entry.rig.bodyPivot.rotation.y = entry.yaw;

        animateCharacterRig(entry.rig, pl, timeSec);

        // Update floating projected DOM label
        const tag = getOrCreateTag(pl, isSelf);
        if (propsRef.current.gameState !== 'PLAYING') {
          tag.container.style.display = 'none';
          return;
        }
        const headWorldY =
          floorLift + 1.66 + (pl.jumpOffset || 0) * 0.036 - (pl.sitting ? 0.16 : 0);
        projVec.set(pl.renderWx, headWorldY, pl.renderWy).project(camera);

        if (projVec.z < -1 || projVec.z > 1) {
          tag.container.style.display = 'none';
          return;
        }

        const sx = (projVec.x * 0.5 + 0.5) * width;
        const sy = (-projVec.y * 0.5 + 0.5) * height;
        tag.container.style.display = 'flex';
        tag.container.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;

        const roleTag = pl.role === 'guru' ? 'Guru · ' : pl.role === 'osis' ? 'OSIS · ' : '';
        const nextBadgeText = `${roleTag}${pl.name}`;
        if (tag.badgeEl.textContent !== nextBadgeText) {
          tag.badgeEl.textContent = nextBadgeText;
        }

        const emote = emotesRef.current[pl.id];
        if (emote && emote.expires > now) {
          tag.emoteEl.style.display = 'block';
          if (tag.emoteEl.textContent !== emote.emoji) tag.emoteEl.textContent = emote.emoji;
        } else {
          tag.emoteEl.style.display = 'none';
        }

        const bubble = chatBubblesRef.current[pl.id];
        if (bubble && bubble.expires > now) {
          tag.bubbleEl.style.display = 'block';
          if (tag.bubbleEl.textContent !== bubble.text) tag.bubbleEl.textContent = bubble.text;
        } else {
          tag.bubbleEl.style.display = 'none';
        }
      });

      // 4. Sync Click-to-Move Marker & 3D Basketball Arcs
      const mt = moveTargetRef.current;
      if (mt && propsRef.current.gameState === 'PLAYING') {
        campus.moveRing.visible = true;
        campus.moveRing.position.set(mt.wx, 0.058, mt.wy);
      } else {
        campus.moveRing.visible = false;
      }

      campus.ballPool.forEach((b) => (b.visible = false));
      let ballIdx = 0;
      worldEffectsRef.current.forEach((ef) => {
        if (ef.type === 'ball' && ballIdx < campus.ballPool.length) {
          const b = campus.ballPool[ballIdx++];
          b.visible = true;
          const bx = ef.wx + (ef.targetWx - ef.wx) * ef.progress;
          const bz = ef.wy + (ef.targetWy - ef.wy) * ef.progress;
          const by = 0.8 + Math.sin(ef.progress * Math.PI) * 2.6;
          b.position.set(bx, by, bz);
          b.rotation.x += 12 * dt;
          b.rotation.z += 9 * dt;
        }
      });

      // 4b. Sync Interactive 3D Soccer Ball position, bounce & roll rotation
      const sb = soccerBallRef.current;
      if (sb) {
        const targetX = sb.wx;
        const targetZ = sb.wy;
        const targetY = 0.26 + Math.max(0, sb.z);
        campus.soccerBallMesh.position.x += (targetX - campus.soccerBallMesh.position.x) * Math.min(1, 18 * dt);
        campus.soccerBallMesh.position.z += (targetZ - campus.soccerBallMesh.position.z) * Math.min(1, 18 * dt);
        campus.soccerBallMesh.position.y += (targetY - campus.soccerBallMesh.position.y) * Math.min(1, 20 * dt);
        campus.soccerBallMesh.rotation.z -= sb.vx * dt * 2.2;
        campus.soccerBallMesh.rotation.x += sb.vy * dt * 2.2;

        campus.soccerBallShadow.position.set(
          campus.soccerBallMesh.position.x,
          0.048,
          campus.soccerBallMesh.position.z
        );
        const sScale = Math.max(0.45, 1 - Math.max(0, sb.z) * 0.25);
        campus.soccerBallShadow.scale.set(sScale, sScale, 1);
      }

      campus.updateAnimations(timeSec);

      // 5. Render 3D Scene + 2D Minimap
      renderer.render(scene, camera);

      const miniCtx = minimapRef.current?.getContext('2d');
      if (miniCtx) {
        renderMinimap(miniCtx, schoolMap, playersRef.current, selfId, soccerBallRef.current);
      }

      cancelNextFrame = scheduleNextFrame(renderer, isSoftwareGl, tick);
    };

    cancelNextFrame = scheduleNextFrame(renderer, isSoftwareGl, tick);

    return () => {
      disposed = true;
      cancelNextFrame();
      ro.disconnect();
      canvas.removeEventListener('click', handlePointerClick);
      canvas.removeEventListener('wheel', handleWheel);
      for (const entry of rigs.values()) {
        entry.rig.dispose();
      }
      rigs.clear();
      for (const item of tagPool.values()) {
        item.container.remove();
      }
      tagPool.clear();
      campus.dispose();
      disposeEnv();
      renderer.dispose();
      mount.innerHTML = '';
    };
  }, [
    chatBubblesRef,
    emotesRef,
    minimapRef,
    moveTargetRef,
    phaseRef,
    playersRef,
    quarterTurnsRef,
    schoolMap,
    selfIdRef,
    soccerBallRef,
    worldEffectsRef,
    zoomRef,
  ]);

  // Keep MAP_SIZE referenced cleanly for sanity
  void MAP_SIZE;

  return (
    <div className="relative w-full h-full overflow-hidden">
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />
      <div
        ref={labelsLayerRef}
        className="pointer-events-none absolute inset-0 overflow-hidden z-10"
      />
    </div>
  );
};

export default NusantaraViewport3D;
