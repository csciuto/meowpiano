import { state } from '../state.js';
import { noteMap } from '../notes.js';
import { applyPitchToLiveVoices } from '../audio.js';

// ── Pitch wheel ───────────────────────────────────────────────────────
// Drag the wheel, or hold ↑ / ↓; let go and it springs back to 0. A recording keeps the moves and one
// 'wheel_release' (playback rebuilds the spring-back, see song.js), not every step of the spring.

export let renderWheel = () => {};
let springTimer = null, keyTimer = null, keyDir = 0, held = false;
const SPRING_STEPS = 20, STEP_MS = 16, KEY_RAMP_MS = 240;   // ↑ / ↓ reach the end of the wheel in 240 ms

function recordBend() {
  if (!state.isRec) return;
  const t = performance.now() - state.recStart;
  // a wheel that sat still, then jumped (a MIDI strip touched somewhere new): keep where it sat until now,
  // or playback would slide there slowly
  for (let i = state.recEvents.length - 1; i >= 0; i--) {
    const e = state.recEvents[i];
    if (e.type === 'wheel_release') break;
    if (e.type === 'pitch') { if (t - e.t > 40) state.recEvents.push({ type: 'pitch', bend: e.bend, t: t - 1 }); break; }
  }
  state.recEvents.push({ type: 'pitch', bend: state.pitchBend, t });
}
/** A MIDI keyboard's pitch wheel: it springs back by itself, so this just follows it. */
export function midiBend(v) {
  if (springTimer) { clearInterval(springTimer); springTimer = null; }
  setBend(v);
  applyPitchToLiveVoices(noteMap);
}
function grabWheel() {
  if (springTimer) { clearInterval(springTimer); springTimer = null; }
  held = true;
}
function setBend(v) {
  v = Math.round(Math.max(-state.pitchMax, Math.min(state.pitchMax, v)) * 100) / 100;
  if (v === state.pitchBend) return;
  state.pitchBend = v;
  renderWheel();
  recordBend();
}
function letGoWheel() {
  if (!held) return;
  held = false;
  if (state.isRec) state.recEvents.push({ type: 'wheel_release', t: performance.now() - state.recStart });
  const from = state.pitchBend;
  let step = 0;
  springTimer = setInterval(() => {
    step++;
    state.pitchBend = step >= SPRING_STEPS ? 0 : from * (1 - step / SPRING_STEPS);
    if (step >= SPRING_STEPS) { clearInterval(springTimer); springTimer = null; }
    renderWheel();
  }, STEP_MS);
}

/** ↑ (dir 1) or ↓ (dir -1) pressed: bend that way until the key comes up. */
export function keyBendStart(dir) {
  if (keyDir === dir) return;
  keyDir = dir;
  grabWheel();
  clearInterval(keyTimer);
  const perStep = state.pitchMax * STEP_MS / KEY_RAMP_MS;
  keyTimer = setInterval(() => setBend(state.pitchBend + dir * perStep), STEP_MS);
}
export function keyBendStop(dir) {
  if (keyDir !== dir) return;
  keyDir = 0;
  clearInterval(keyTimer); keyTimer = null;
  letGoWheel();
}

export function initPitchWheel() {
  const track  = document.getElementById('pitchTrack');
  const thumb  = document.getElementById('pitchThumb');
  const valLbl = document.getElementById('pitchVal');
  const TRACK_H = 164, THUMB_H = 32;
  const travel  = TRACK_H - THUMB_H;
  let dragging = false, startY = 0, startBend = 0;

  renderWheel = () => {
    thumb.style.top = (travel / 2) * (1 - state.pitchBend / state.pitchMax) + 'px';
    valLbl.textContent = (state.pitchBend >= 0 ? '+' : '') + state.pitchBend.toFixed(2);
    applyPitchToLiveVoices(noteMap);
  };

  track.addEventListener('pointerdown', e => {
    grabWheel();
    dragging = true; startY = e.clientY; startBend = state.pitchBend;
    thumb.classList.add('active');
    track.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  track.addEventListener('pointermove', e => {
    if (!dragging) return;
    setBend(startBend - ((e.clientY - startY) / (travel / 2)) * state.pitchMax);
  });
  function release() {
    if (!dragging) return;
    dragging = false;
    thumb.classList.remove('active');
    letGoWheel();
  }
  track.addEventListener('pointerup',     release);
  track.addEventListener('pointercancel', release);

  renderWheel();
}
