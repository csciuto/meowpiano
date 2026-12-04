import { state } from '../state.js';
import { applySustainToLiveVoices } from '../audio.js';

// ── Sustain pedal ─────────────────────────────────────────────────────

export function setSustain(on) {
  state.sustain = on;
  if (state.isRec) {
    state.recEvents.push({ type: on ? 'sustain_on' : 'sustain_off', t: performance.now() - state.recStart });
  }
  applySustainToLiveVoices(on);
}

export function updateSustainUI() {
  const btn = document.getElementById('btnSustain');
  btn.style.color      = state.sustain ? '#080B14' : '#44DDFF';
  btn.style.background = state.sustain ? '#44DDFF' : 'transparent';
}

export function initSustain() {
  const btn = document.getElementById('btnSustain');
  const release = () => { setSustain(false); updateSustainUI(); };
  btn.addEventListener('pointerdown', e => {
    e.preventDefault();
    btn.setPointerCapture(e.pointerId);
    setSustain(true);
    updateSustainUI();
  });
  btn.addEventListener('pointerup',     release);
  btn.addEventListener('pointercancel', release);
}
