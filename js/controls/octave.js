import { state } from '../state.js';
import { OCTAVE_LABELS, SHIFTS, applyOctaveShift, shownNote } from '../notes.js';

// ── Octave buttons ────────────────────────────────────────────────────

let _onOctave = () => {};
/** Called after the octave changes (the keys in view change, so what's lit does too). */
export function onOctaveChange(f) { _onOctave = f; }

export function setOctave(shift) {
  shift = Math.max(SHIFTS[0], Math.min(SHIFTS[SHIFTS.length - 1], shift));
  state.octaveShift = shift;
  if (state.isRec) {
    state.recEvents.push({ type: 'octave', shift, t: performance.now() - state.recStart });
  }
  applyOctaveShift(shift);
  document.querySelector('.octave-bar').textContent = OCTAVE_LABELS[String(shift)] || '';
  document.querySelectorAll('.key-note[data-note]').forEach(el => { el.textContent = shownNote(el.dataset.note, shift); });
  SHIFTS.forEach(v => {
    const btn = document.getElementById('oct' + v);
    if (!btn) return;
    btn.style.background = (v === shift) ? '#AA88FF' : 'transparent';
    btn.style.color      = (v === shift) ? '#080B14' : '#AA88FF';
  });
  _onOctave();
}

export function initOctaveButtons() {
  SHIFTS.forEach(v => {
    const btn = document.getElementById('oct' + v);
    if (btn) btn.addEventListener('click', () => setOctave(v));
  });
}
