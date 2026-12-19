import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { MapIndex } from '../game/world/MapData';
import { World } from '../game/world/World';
import { Environment } from '../game/world/Environment';
import { PostFX } from '../game/render/PostFX';

/**
 * Live main-menu backdrop: a slice of the real OSM city (Sea View / Clifton) at golden hour,
 * filmed by a slow orbiting camera. 30 FPS cap, reduced resolution, no traffic or physics.
 * It pauses (renders nothing) while `paused`, and is fully disposed on unmount.
 */
export function MenuBackdrop({ index, paused, reducedMotion }: { index: MapIndex | null; paused: boolean; reducedMotion: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'live' | 'failed'>('loading');
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const rmRef = useRef(reducedMotion);
  rmRef.current = reducedMotion;

  useEffect(() => {
    if (!index) return;
    let disposed = false;
    let raf = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let post: PostFX | null = null;
    let env: Environment | null = null;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 1, 6000);
    let ro: ResizeObserver | null = null;
    (async () => {
      try {
        const el = host.current!;
        renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1) * 0.8);
        renderer.shadowMap.enabled = true;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.55;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        const r = renderer;
        post = new PostFX(r, scene, camera, { msaa: 0, bloom: true, ambientOcclusion: false, motionBlur: false, grain: true });
        const world = new World(scene, index, 1);
        world.viewRadius = 520;
        env = new Environment(scene, r, 1);
        env.time = 17.75;
        env.timeScale = 0;
        env.setWeather('sunny');
        const cx = -2250, cz = 860;
        await world.preload(cx, cz, 520);
        if (disposed) return;
        el.appendChild(r.domElement);
        const resize = () => {
          const w = el.clientWidth, h = el.clientHeight;
          r.setSize(w, h, false);
          r.domElement.style.width = '100%';
          r.domElement.style.height = '100%';
          post!.setSize(w, h, r.getPixelRatio());
          camera.aspect = w / Math.max(1, h);
          camera.updateProjectionMatrix();
        };
        ro = new ResizeObserver(resize);
        ro.observe(el);
        resize();
        const focus = new THREE.Vector3(cx, 0, cz);
        let t = 0;
        let last = performance.now();
        let lastFrame = 0;
        let first = true;
        const loop = () => {
          raf = requestAnimationFrame(loop);
          const now = performance.now();
          if (pausedRef.current || now - lastFrame < 1000 / 30 - 2) return;
          lastFrame = now;
          const dt = Math.min(0.05, (now - last) / 1000);
          last = now;
          if (!rmRef.current) t += dt;
          const a = 2.2 + t * 0.018;
          camera.position.set(cx + Math.cos(a) * 300, 70 + Math.sin(t * 0.05) * 8, cz + Math.sin(a) * 300);
          camera.lookAt(cx + Math.cos(a + 2.4) * 60, 8, cz + Math.sin(a + 2.4) * 60);
          world.update(camera.position.x, camera.position.z);
          env!.update(dt, focus, camera, world);
          post!.update(dt, env!.nightFactor, 0, 0);
          post!.render();
          if (first) {
            first = false;
            setState('live');
          }
        };
        loop();
      } catch (e) {
        console.warn('Menu backdrop unavailable', e);
        if (!disposed) setState('failed');
      }
    })();
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      env?.dispose();
      post?.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) {
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
          mat.dispose();
        }
      });
      if (renderer) {
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      }
    };
  }, [index]);

  return (
    <>
      <div ref={host} className={`backdrop ${state !== 'live' ? 'fallback' : ''}`} />
      <div className="backdrop-shade" />
      <div className="backdrop-fade" style={{ opacity: state === 'loading' ? 1 : 0 }} />
    </>
  );
}
