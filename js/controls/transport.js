import { state } from '../state.js';
import { noteMap } from '../notes.js';
import { pbSustainOn, pbSustainOff, pbNoteOn, pbNoteOff, stopAllPbVoices, boot } from '../audio.js';
import { playable, songText, readSong, fitSong, stateAt, fmtTime, LINK_CAP } from '../song.js';
import { fromMidi, toMidi } from '../midi.js';
import { toText, fromText, isSongText } from '../songtext.js';
import { renderWheel } from './wheel.js';
import { _renderHandles } from './loop.js';

// ── Transport (record / play / pause / seek / open / save / share) ────────
// A take is kept whole, however long. SAVE writes all of it as a MIDI file (midi.js); OPEN reads one. SHARE puts
// it in a link (song.js). A link holds LINK_CAP characters, so how much time fits depends on how busy the music
// is; a song too long for one keeps its last part in the link (the warm-up goes, the latest stays). The status
// warns as soon as a song is known not to fit.

const settingsNow = () => ({ loopStart: state.loopStart, loopEnd: state.loopEnd, crossfade: state.crossfade, grainDur: state.grainDur, grainOverlap: state.grainOverlap, tuning: state.tuning });
const linkBase = () => location.origin + location.pathname + '#song=';
const linkRoom = () => LINK_CAP - linkBase().length;
const SKIP_MS = 10000;   // ⏪ / ⏩

let _status = () => {}, _setTake = () => {};
const toastTimers = {};
function popup(id, text, ms) {
  const el = document.getElementById(id);
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimers[id]);
  toastTimers[id] = setTimeout(() => el.classList.remove('show'), ms);
}

/** Open the song in the address, if there is one. Returns true if it loaded. */
export async function loadSongFromLink() {
  const m = location.hash.match(/^#song=([\w-]+)$/);
  if (!m) return false;
  try {
    const song = await readSong(m[1]);
    applySettings(song.settings);
    _setTake(song.events, song.end, { kind: 'link', title: song.settings.title || '', link: { text: m[1], cut: false } });
    _status((song.settings.title ? song.settings.title + ' · ' : 'song loaded · ') + fmtTime(song.end) + ' · press PLAY');
    popup('playToast', 'SONG LOADED · ' + fmtTime(song.end), 5000);
    document.getElementById('btnPlay').classList.add('ready');   // glows until played
    return true;
  } catch (e) {
    _status("that song link is damaged");
    return false;
  }
}
function applySettings(st) {
  state.loopStart = st.loopStart; state.loopEnd = st.loopEnd;
  _renderHandles();
  for (const [id, v] of [['crossfadeSlider', st.crossfade], ['grainSlider', st.grainDur], ['scatterSlider', st.grainOverlap], ['tuneSlider', st.tuning]]) {
    const el = document.getElementById(id);
    el.value = v; el.dispatchEvent(new Event('input'));
  }
}

export function initTransport(onRefresh, onStatus) {
  const $ = id => document.getElementById(id);
  const btnRecord = $('btnRecord'), btnPlay = $('btnPlay'), btnLoop = $('btnLoop'), btnStop = $('btnStop');
  const btnBack = $('btnBack'), btnFwd = $('btnFwd'), btnClear = $('btnClear');
  const btnOpen = $('btnOpen'), btnSave = $('btnSave'), btnText = $('btnText'), btnShare = $('btnShare');
  const seek = $('seek'), songName = $('songName');
  _status = onStatus;

  // the take: what's loaded or just recorded, where it came from, and its link (made when first shared)
  let take = { kind: 'none' }, evs = [], total = 0, pos = 0, pbStart = 0, watch = null, recSettings = null;
  let midiFile = null, fileName = '';

  function setTake(events, end, info) {
    state.recEvents = events; state.recEnd = end;
    take = info;
    evs = playable(events);
    total = Math.max(end || 0, evs.reduce((m, e) => Math.max(m, e.t), 0));
    pos = 0;
    const has = events.some(e => e.type === 'on');
    for (const b of [btnPlay, btnLoop, btnBack, btnFwd, btnSave, btnText, btnShare]) b.disabled = !has;
    seek.hidden = !has;
    songName.hidden = !has;
    songName.value = take.title || '';
    seek.max = String(Math.max(1, Math.round(total)));
    showPos(0);
  }
  _setTake = setTake;
  function clearTake() {
    setTake([], 0, { kind: 'none' });
    midiFile = null; fileName = '';
    $('parts').hidden = true; $('partList').textContent = '';
    btnPlay.classList.remove('ready');
    if (location.hash) history.replaceState(null, '', location.pathname);
  }

  // ── playing ──
  const now = () => (state.isPlay ? Math.min(total, performance.now() - pbStart) : pos);
  let seeking = false, progTimer = null;
  function showPos(t) {
    if (!seeking) seek.value = String(Math.round(t));
    seek.style.setProperty('--fill', (total ? 100 * t / total : 0) + '%');
    seek.setAttribute('aria-valuetext', fmtTime(t) + ' of ' + fmtTime(total));
  }
  // the song's name stays in view while it plays, shortened if long
  const shortTitle = () => !take.title ? '' : (take.title.length > 28 ? take.title.slice(0, 27).trimEnd() + '…' : take.title) + ' · ';
  function tick() {
    const t = now();
    showPos(t);
    onStatus((state.isPlay ? 'PLAYING ' : 'PAUSED ') + shortTitle() + fmtTime(t) + ' / ' + fmtTime(total), state.isPlay ? 'playing' : '');
  }
  function playLabel() { btnPlay.innerHTML = state.isPlay ? '&#x275A;&#x275A; PAUSE' : '&#x25B6; PLAY'; }

  function startPb(from = pos) {
    if (!evs.length) return;
    halt();
    if (from >= total - 50) from = 0;
    btnPlay.classList.remove('ready');
    $('playToast').classList.remove('show');
    state.isPlay = true; pbStart = performance.now() - from;
    btnPlay.classList.add('active'); playLabel();
    $('pitchThumb').classList.add('playback');
    // start as the song stood at `from`: pedal, wheel, notes already sounding
    const at = stateAt(evs, from);
    if (at.pedal) pbSustainOn();
    state.pitchBend = at.bend; renderWheel();
    for (const e of at.sounding) {
      const n = noteMap[e.note];
      if (!n) continue;
      pbNoteOn(n, e.freq, true, e.ls, e.le, e.dec, onRefresh, e.vel);
      if (e.up) pbNoteOff(n);
    }
    for (const ev of evs) {
      if (ev.t < from) continue;
      state.timers.push(setTimeout(() => {
        if (ev.type === 'sustain_on')   { pbSustainOn();  return; }
        if (ev.type === 'sustain_off')  { pbSustainOff(); return; }
        if (ev.type === 'pitch') { state.pitchBend = ev.bend; renderWheel(); return; }   // the wheel moves as recorded
        const n = noteMap[ev.note];
        if (!n) return;
        if (ev.type === 'on')  pbNoteOn(n, ev.freq, true, ev.ls, ev.le, ev.dec, onRefresh, ev.vel);
        if (ev.type === 'off') pbNoteOff(n);
        onRefresh();
      }, ev.t - from));
    }
    state.timers.push(setTimeout(() => {
      halt(); pos = 0; showPos(0);
      if (state.loop) startPb(0); else onStatus((take.title ? take.title + ' · ' : '') + 'done');
    }, total - from + 800));
    tick(); progTimer = setInterval(tick, 250);
  }
  // stop the sound and the clock; the position stays wherever it's set next
  function halt() {
    state.timers.forEach(clearTimeout);
    state.timers = [];
    clearInterval(progTimer); progTimer = null;
    state.isPlay = false;
    btnPlay.classList.remove('active'); playLabel();
    stopAllPbVoices();
    state.pitchBend = 0; renderWheel();
    $('pitchThumb').classList.remove('playback');
    onRefresh();
  }
  function pause() { pos = now(); halt(); showPos(pos); tick(); }
  function moveTo(t) {
    t = Math.max(0, Math.min(total, t));
    if (state.isPlay) startPb(t); else { pos = t; showPos(t); tick(); }
  }

  // ── recording ──
  function startRec() {
    halt();
    clearTake();
    state.isRec = true;
    state.recStart = performance.now();
    recSettings = settingsNow();
    state.loop = false; btnLoop.classList.remove('active');
    btnRecord.classList.add('active');
    btnRecord.innerHTML = '&#x25CF; REC';
    onStatus('RECORDING 0:00', 'recording');
    boot();
    // how much of the take a link would hold: once it's full, the link keeps the latest part
    let full = false;
    watch = setInterval(async () => {
      if (!state.isRec) return;
      const t = performance.now() - state.recStart;
      if (!full) {
        const len = (await songText(state.recEvents, t, recSettings)).length;
        if (!state.isRec) return;
        full = len > linkRoom();
        if (!full) { onStatus('RECORDING ' + fmtTime(t) + ' · LINK ' + Math.round(100 * len / linkRoom()) + '%', 'recording'); return; }
      }
      onStatus('RECORDING ' + fmtTime(t) + ' · LINK: LAST PART', 'recording');
    }, 1000);
  }
  async function finishRec() {
    if (!state.isRec) return;
    state.isRec = false;
    clearInterval(watch);
    btnRecord.classList.remove('active');
    btnRecord.innerHTML = '&#x23FA; REC';
    const end = performance.now() - state.recStart, raw = state.recEvents;
    if (!raw.some(e => e.type === 'on')) { setTake([], 0, { kind: 'none' }); onStatus('nothing recorded'); return; }
    const link = await makeLink(raw, end, recSettings);
    setTake(raw, end, { kind: 'take', link });
    onStatus('recorded ' + fmtTime(end) + ' · ' + linkNote(link));
  }

  // the name: type one for any song; it goes in the link and the saved file
  songName.addEventListener('input', () => {
    take.title = songName.value.trim();
    if (take.link) take.link = null;   // the link is made again, with the new name, when shared
    if (location.hash) history.replaceState(null, '', location.pathname);
    if (state.isPlay) tick();
  });

  // ── links ──
  async function makeLink(events, end, settings) {
    const fit = await fitSong(events, end, { ...settings, title: take.title || undefined }, linkRoom(), 'last');
    return { text: fit.text, cut: fit.cut, len: fit.end };
  }
  const linkNote = l => l.cut ? 'LINK: LAST ' + fmtTime(l.len)
    : 'LINK ' + Math.round(100 * (linkBase().length + l.text.length) / LINK_CAP) + '%';

  btnShare.addEventListener('click', async () => {
    if (!state.recEvents.length) return;
    if (!take.link) take.link = await makeLink(state.recEvents, state.recEnd, settingsNow());
    const l = take.link, url = linkBase() + l.text;
    history.replaceState(null, '', url);
    let copied = false;
    try { await navigator.clipboard.writeText(url); copied = true; } catch (_) {}
    const part = l.cut ? ' · last ' + fmtTime(l.len) + ' of ' + fmtTime(state.recEnd) : '';
    onStatus((copied ? 'link copied' : 'link in the address bar') + part + ' · ' + url.length.toLocaleString('en-US') + ' chars');
    popup('shareToast', (copied ? 'LINK COPIED!' : 'LINK IN ADDRESS BAR') + (l.cut ? ' · LAST ' + fmtTime(l.len) : ''), l.cut ? 4000 : 2600);
  });

  // ── files ──
  // SAVE writes a MIDI file, for other music programs; TEXT writes the same song as lines a person can read and edit
  function download(blob, ext) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const safe = (take.title || '').replace(/[\\/:*?"<>|]+/g, '').trim();
    a.download = (safe ? safe + (take.kind === 'file' ? ' (meow)' : '')
      : 'meowpiano-' + new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')) + ext;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    onStatus('saved ' + a.download);
  }
  btnSave.addEventListener('click', () => {
    if (!state.recEvents.length) return;
    const bytes = toMidi(state.recEvents, state.recEnd, { ...settingsNow(), title: take.title || undefined });
    download(new Blob([bytes], { type: 'audio/midi' }), '.mid');
    popup('saveToast', 'MIDI SAVED!', 2600);
  });
  btnText.addEventListener('click', () => {
    if (!state.recEvents.length) return;
    const text = toText(state.recEvents, state.recEnd, { ...settingsNow(), title: take.title || undefined });
    download(new Blob([text], { type: 'text/plain' }), '.txt');
    popup('textToast', 'TEXT SAVED!', 2600);
  });

  // OPEN: a MIDI file becomes the take; with more than one instrument, choose which to play
  const parts = $('parts'), partList = $('partList'), fileInput = $('midiFile');
  btnOpen.addEventListener('click', () => {
    if (state.isRec) return;
    fileInput.value = ''; fileInput.click();
  });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    if (!f) return;
    let file;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const asText = /\.txt$/i.test(f.name) || isSongText(new TextDecoder().decode(bytes.subarray(0, 64)));
    if (asText) {
      // a song as text (TEXT writes these; they can be written by hand too): a bad line is named
      try { file = fromText(new TextDecoder().decode(bytes)); } catch (e) { onStatus("couldn't read that song: " + e.message); return; }
      if (!file.parts.length) { onStatus('no notes in that song'); return; }
    } else try { file = fromMidi(bytes); } catch (_) {
      // a web page saved as .mid (GitHub's file view, say) is the usual mix-up
      const page = /^\s*<(!doctype|html)/i.test(new TextDecoder().decode(bytes.subarray(0, 64)));
      onStatus(page ? 'that file is a saved web page, not MIDI' : "couldn't read that MIDI file");
      return;
    }
    if (!file.parts.length) { onStatus('no notes in that MIDI file'); return; }
    halt();
    clearTake();
    midiFile = file; fileName = f.name.replace(/\.(midi?|txt)$/i, '');
    if (file.settings) applySettings({ ...settingsNow(), ...file.settings });
    for (const p of file.parts) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox'; box.value = p.id; box.checked = !p.drums;
      box.addEventListener('change', () => { halt(); useParts(); });
      const count = document.createElement('span');
      count.className = 'count'; count.textContent = '· ' + p.notes;
      label.append(box, p.name + ' ', count);
      partList.append(label);
    }
    parts.hidden = file.parts.length < 2;
    useParts();
    popup('playToast', 'SONG LOADED · ' + fmtTime(state.recEnd), 5000);
    btnPlay.classList.add('ready');
  });
  function useParts() {
    if (!midiFile) return;
    let ids = [...partList.querySelectorAll('input:checked')].map(b => b.value);
    if (midiFile.parts.length === 1) ids = [midiFile.parts[0].id];
    const { events, end } = midiFile.build(ids);
    // a name typed for this file stays when instruments change
    setTake(events, end, { kind: 'file', title: take.kind === 'file' ? take.title : (midiFile.title || fileName) });
    if (location.hash) history.replaceState(null, '', location.pathname);
    const notes = events.filter(e => e.type === 'on').length;
    const line = (take.title || fileName) + ' · ' + fmtTime(end) + ' · ' + notes.toLocaleString('en-US') + ' notes';
    onStatus(line + (notes ? ' · press PLAY' : ''));
    // too long for one link? say so now, not at SHARE
    if (!notes) return;
    const mine = take;
    makeLink(events, end, settingsNow()).then(l => {
      if (take !== mine || mine.link) return;
      mine.link = l;
      if (l.cut && !state.isPlay) onStatus(line + ' · ' + linkNote(l));
    });
  }

  // ── buttons ──
  btnRecord.addEventListener('click', () => { if (state.isRec) finishRec(); else startRec(); });
  btnPlay.addEventListener('click', () => {
    if (state.isRec) return;
    if (state.isPlay) pause(); else boot().then(() => startPb());
  });
  btnBack.addEventListener('click', () => moveTo(now() - SKIP_MS));
  btnFwd.addEventListener('click', () => moveTo(now() + SKIP_MS));
  btnLoop.addEventListener('click', () => {
    if (btnLoop.disabled) return;
    state.loop = !state.loop;
    btnLoop.classList.toggle('active', state.loop);
    if (state.loop && !state.isPlay && evs.length) boot().then(() => startPb());
  });
  btnStop.addEventListener('click', () => {
    if (state.isRec) finishRec();
    else onStatus('stopped');
    halt(); pos = 0; showPos(0);
    state.loop = false;
    btnLoop.classList.remove('active');
  });
  btnClear.addEventListener('click', () => {
    if (state.isPlay || state.isRec) return;
    clearTake();
    state.loop = false;
    btnLoop.classList.remove('active');
    onStatus('cleared');
  });

  // the seek bar: drag to look, let go to move there
  seek.addEventListener('pointerdown', () => { seeking = true; });
  seek.addEventListener('input', () => {
    const t = +seek.value;
    seek.style.setProperty('--fill', (100 * t / total) + '%');
    if (!state.isPlay) { pos = t; tick(); }
  });
  seek.addEventListener('change', () => { seeking = false; moveTo(+seek.value); });

  setTake([], 0, { kind: 'none' });
}
