import type { Settings } from '../game/state/save';
import { setUiVolume } from './uiSound';

/** Apply the display / accessibility settings that live in CSS (shared by menus and HUD). */
export function applyDisplay(s: Settings) {
  const r = document.documentElement.style;
  r.setProperty('--hud-scale', String(s.hudScale));
  r.setProperty('--text-scale', String(s.textScale));
  r.setProperty('--safe', String(s.safeZone));
  document.documentElement.classList.toggle('reduce-motion', s.reducedMotion);
  setUiVolume(s.masterVolume, s.uiVolume);
}

export function isFullscreen() {
  return !!document.fullscreenElement;
}

export async function setFullscreen(on: boolean) {
  try {
    if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    else if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch {
    /* denied by the browser — the toggle simply stays off */
  }
}
