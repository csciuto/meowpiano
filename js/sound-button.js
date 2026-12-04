import { actx, boot, noteBufs } from './audio.js';
import { SAMPLES } from './notes.js';

/**
 * On a touchscreen a key can't turn the sound on: the browser only lets sound start as a finger lifts, so the
 * first key pressed would be silent. Until the keys are playable, a button over them does it instead. Playable
 * means every sample is loaded and the audio is running with its clock moving: on a phone it can report running
 * and then flick off for a second or two while the phone opens its audio output. It comes back if sound stops.
 */
export function soundButton(piano) {
  if (!matchMedia('(pointer: coarse)').matches || !piano) return;
  const host = document.createElement('div');          // the piano scrolls sideways; the button must not
  host.className = 'sound-host';
  piano.parentNode.insertBefore(host, piano);
  host.appendChild(piano);
  const btn = document.createElement('button');
  btn.className = 'sound-on';
  btn.type = 'button';
  btn.textContent = 'Tap for sound';
  host.appendChild(btn);

  let lastClock = -1, tapped = false;
  const playable = () => {
    if (!actx || actx.state !== 'running' || Object.keys(noteBufs).length < SAMPLES.length) { lastClock = -1; return false; }
    const moving = lastClock >= 0 && actx.currentTime > lastClock + 0.05;
    if (lastClock < 0 || moving) lastClock = actx.currentTime;
    return moving;
  };
  setInterval(() => {
    const ok = playable();
    btn.hidden = ok;
    if (!ok) btn.textContent = tapped && actx ? 'Starting…' : 'Tap for sound';
  }, 150);
  btn.addEventListener('click', () => {
    tapped = true;
    btn.textContent = 'Starting…';
    boot();
    if (actx && actx.state !== 'running') actx.resume().catch(() => {});
  });
  // the phone may switch a running context off a moment later: resume it while the page is on screen
  const watch = setInterval(() => {
    if (!actx) return;
    clearInterval(watch);
    actx.addEventListener('statechange', () => {
      if (actx.state === 'suspended' && document.visibilityState === 'visible') actx.resume().catch(() => {});
    });
  }, 100);
}
