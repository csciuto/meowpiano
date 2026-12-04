import { state } from '../state.js';
import { noteMap } from '../notes.js';
import { applyLoopToLiveVoices, applyPitchToLiveVoices, noteBufs } from '../audio.js';

// ── Loop waveform canvas ──────────────────────────────────────────────

export function drawLoopWaveform() {
  const canvas = document.getElementById('loopCanvas');
  if (!canvas) return;
  const ref = noteBufs['A4'];
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (!ref) return;

  const data = ref.getChannelData(0);
  const totalFrames = data.length;
  const dur = ref.duration;

  // Zero-crossing guide
  ctx.strokeStyle = 'rgba(100, 80, 150, 0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();

  // Waveform: min/max peaks per pixel column
  ctx.fillStyle = 'rgba(150, 110, 255, 0.55)';
  for (let x = 0; x < W; x++) {
    const sf = Math.floor((x / W) * totalFrames);
    const ef = Math.floor(((x + 1) / W) * totalFrames);
    let mn = 0, mx = 0;
    for (let i = sf; i < ef; i++) {
      if (data[i] < mn) mn = data[i];
      if (data[i] > mx) mx = data[i];
    }
    const yMin = Math.round((1 - mx) / 2 * H);
    const yMax = Math.round((1 - mn) / 2 * H);
    ctx.fillRect(x, yMin, 1, Math.max(1, yMax - yMin));
  }

  const inX  = (state.loopStart / dur) * W;
  const outX = (state.loopEnd   / dur) * W;

  // Loop region tint
  ctx.fillStyle = 'rgba(255,45,120,0.08)';
  ctx.fillRect(inX, 0, outX - inX, H);

  // Crossfade zone near OUT
  const crossW = (state.crossfade / dur) * W;
  ctx.fillStyle = 'rgba(170,136,255,0.18)';
  ctx.fillRect(outX - crossW, 0, crossW, H);

  // IN marker (pink)
  ctx.strokeStyle = '#FF2D78';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(inX, 0); ctx.lineTo(inX, H); ctx.stroke();

  // OUT marker (purple)
  ctx.strokeStyle = '#AA88FF';
  ctx.beginPath(); ctx.moveTo(outX, 0); ctx.lineTo(outX, H); ctx.stroke();
}

// ── Settings panel ────────────────────────────────────────────────────

export let _renderHandles = () => {};

export function initSettings() {
  // Toggle panel
  document.getElementById('btnLoopEdit').addEventListener('click', function () {
    const p = document.getElementById('loopPanel');
    const open = p.style.display !== 'none';
    p.style.display = open ? 'none' : 'flex';
    this.innerHTML = open ? '&#x25B6;' : '&#x25C4;';
    if (!open) renderHandles(); // re-render after reveal so offsetWidth is valid
  });

  // Dual-handle loop-point slider
  const track  = document.getElementById('sliderTrack');
  const fill   = document.getElementById('sliderFill');
  const hS     = document.getElementById('handleStart');
  const hE     = document.getElementById('handleEnd');
  const lblS   = document.getElementById('lblStart');
  const lblE   = document.getElementById('lblEnd');
  const MIN_GAP = 0.02;
  let dragging = null;

  function posToVal(px) {
    return Math.max(0, Math.min(state.sampleDur, (px / track.offsetWidth) * state.sampleDur));
  }
  function valToPos(v) {
    return (v / state.sampleDur) * track.offsetWidth;
  }
  function renderHandles() {
    hS.style.left = valToPos(state.loopStart) + 'px';
    hE.style.left = valToPos(state.loopEnd)   + 'px';
    fill.style.left  = valToPos(state.loopStart) + 'px';
    fill.style.width = (valToPos(state.loopEnd) - valToPos(state.loopStart)) + 'px';
    lblS.textContent = state.loopStart.toFixed(2);
    lblE.textContent = state.loopEnd.toFixed(2);
    drawLoopWaveform();
  }

  function onMove(e) {
    if (!dragging) return;
    const rect = track.getBoundingClientRect();
    const px = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    const v = Math.round(posToVal(px) * 100) / 100;
    if (dragging === 'start') {
      state.loopStart = Math.max(0, Math.min(v, state.loopEnd - MIN_GAP));
    } else {
      state.loopEnd = Math.min(state.sampleDur, Math.max(v, state.loopStart + MIN_GAP));
    }
    renderHandles();
    applyLoopToLiveVoices();
  }

  hS.addEventListener('pointerdown', e => { dragging = 'start'; hS.style.cursor = 'grabbing'; e.preventDefault(); });
  hE.addEventListener('pointerdown', e => { dragging = 'end';   hE.style.cursor = 'grabbing'; e.preventDefault(); });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', () => { dragging = null; hS.style.cursor = 'grab'; hE.style.cursor = 'grab'; });

  // Crossfade slider
  document.getElementById('crossfadeSlider').addEventListener('input', function () {
    state.crossfade = parseFloat(this.value);
    document.getElementById('crossfadeLbl').textContent = Math.round(state.crossfade * 1000) + 'ms';
    drawLoopWaveform();
  });

  // Grain size slider
  document.getElementById('grainSlider').addEventListener('input', function() {
    state.grainDur = parseFloat(this.value);
    document.getElementById('grainLbl').textContent = Math.round(state.grainDur * 1000) + 'ms';
  });

  // Scatter (overlap) slider
  document.getElementById('scatterSlider').addEventListener('input', function() {
    state.grainOverlap = parseFloat(this.value);
    document.getElementById('scatterLbl').textContent = Math.round(state.grainOverlap * 100) + '%';
  });

  // Tuning: A4 in Hz
  document.getElementById('tuneSlider').addEventListener('input', function () {
    state.tuning = parseFloat(this.value);
    document.getElementById('tuneLbl').textContent = state.tuning + 'Hz';
    applyPitchToLiveVoices(noteMap);
  });

  // Copy button
  document.getElementById('btnCopyLoop').addEventListener('click', () => {
    const txt = `loopStart: ${state.loopStart.toFixed(3)}, loopEnd: ${state.loopEnd.toFixed(3)}, grainDur: ${state.grainDur}, grainOverlap: ${state.grainOverlap}`;
    navigator.clipboard.writeText(txt).catch(() => {});
  });

  _renderHandles = renderHandles;
  renderHandles();
}
