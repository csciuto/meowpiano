# How Meow Piano is built

A static site: HTML, CSS and plain ES modules, no framework, no bundler, no runtime dependencies. Everything
runs in the browser; nothing is uploaded and there is no server beyond GitHub Pages. About 2,000 lines of
app code (`js/`) and 1,100 of tests.

## Runtime

| Piece | What it uses |
|---|---|
| Sound | **Web Audio API**: `AudioBufferSourceNode`, `GainNode`, `AnalyserNode` (the waveform) |
| MIDI keyboard | **Web MIDI API** (`navigator.requestMIDIAccess`). Chrome, Edge, Firefox; not Safari |
| MIDI files | Hand-written reader and writer for Standard MIDI Files (`js/midi.js`), no library |
| Song links | `CompressionStream('deflate-raw')` + base64url, in the URL fragment |
| Fonts | Press Start 2P from Google Fonts |
| Libraries | None at runtime |

Dev only: Vitest (unit tests), Playwright + axe-core (browser and accessibility tests), sharp (writes the
help page's animated WebP clips). Offline, once: librosa (Python) to make the 61 note samples.

## Files

```
index.html        the piano; help.html the guide (clips in help/)
css/style.css     all styling
js/
  main.js         wiring: computer keys, MIDI keyboard hooks, what's lit, startup
  state.js        one shared mutable state object (settings, voices, the take)
  notes.js        the 25 keys (C4–C6), their base frequencies and computer keys; the 61 samples (C2–C7)
  keyboard.js     builds the on-screen keys; mouse and touch (glide across keys)
  audio.js        the sound engine: voices, granular sustain, pedal, bends
  controls/       the panels and the transport, one module each:
    sustain.js      the SUSTAIN pedal
    octave.js       the octave buttons
    loop.js         the settings panel: loop window and its waveform, grain, tuning
    wheel.js        the pitch wheel (drag, ↑ / ↓, a MIDI keyboard's wheel)
    transport.js    REC/PLAY/seek, links (SHARE), files (OPEN/SAVE/TEXT)
  song.js         the song-link format; playback helpers (spring-back, state at a time, cutting to fit)
  midi.js         .mid read/write; turning a file's instruments into piano events
  songtext.js     songs as plain text, written and read (TEXT, OPEN): one line per note, pedal change or wheel move
  vendor/midi-in.js   live MIDI keyboard input (shared module; `npm run vendor` refreshes it)
  dsp.js          loop-window search (tested; not used at runtime)
sounds/           meow.ogg (source) and notes/*.ogg (one pre-pitched sample per semitone, C2–C7)
songs/            canon-in-d.mid, brahms-lullaby.mid (tests and demos; made by scripts/make-*.js)
scripts/          process_samples.py (makes sounds/notes), make-canon.js, make-lullaby.js,
                  demo-links.js (rewrites help.html's Hear links from songs/)
tools/            help-clips.js (records help/*.webp, and help/phone/*.webp with --phone)
tests/, e2e/      unit tests (Vitest) and browser tests (Playwright, desktop + phone, axe)
```

`song.js`, `midi.js`, `notes.js` and `dsp.js` are pure (no DOM, no audio) and carry most of the unit tests.

## How it fits together

```mermaid
flowchart LR
  K[mouse / touch / computer keys] --> M[main.js]
  MI[MIDI keyboard<br/>vendor/midi-in.js] --> M
  M -->|note on/off, pedal, bend| A[audio.js<br/>voices]
  M -->|while recording| R[(state.recEvents)]
  F[.mid file] -->|midi.js fromMidi| R
  L[#song= link] -->|song.js readSong| R
  R -->|controls/transport.js playback timers| A
  R -->|song.js songText| L2[link]
  R -->|midi.js toMidi| F2[.mid file]
  A --> WA[Web Audio graph]
```

Everything that plays, whether recorded, opened from a file or opened from a link, becomes the same list of
events: `on` (note, frequency, loop points, time), `off`, `sustain_on/off`, `pitch` (wheel position) and
`wheel_release`. Playback, the seek bar, links and MIDI files all read and write that one list.

## The sound

There is one recording of a cat (Silas). `scripts/process_samples.py` pitch-shifts it offline into 61 samples
of equal length, one per semitone from C2 to C7 (phase vocoder, so higher notes don't get shorter). Every
range plays its own samples at normal speed; only the pitch wheel and the tuning slider change the speed. The
recording's held note is 630 Hz (`SAMPLE_ROOT`, measured), so each key sounds at its name. First it cleans the recording: a 200 Hz
high-pass for low rumble (8–80 Hz), then spectral subtraction of a steady hum (about 120 Hz with overtones, likely
a fan): each frequency's quiet level over the clip is subtracted, which takes the hum down 20+ dB and the meow
under 1 dB. Notch filters wouldn't work, since one overtone (597 Hz) sits on the meow's own pitch. Notes outside those two octaves, octave
shifts, the pitch wheel and tuning are all `playbackRate` on top of the nearest sample.

A held note can't just loop the sample (it would sound like "meowowow"), so each voice is two layers:

1. **Attack**: the sample plays from the start and fades out at the loop-in point.
2. **Sustain**: a granular cloud. Every few tens of milliseconds a short grain (20–200 ms, the GRAIN slider)
   starts at a random spot between loop-in and loop-out, with a half-sine envelope; grains overlap by the
   SCATTER amount. Random grains don't line up, so their power adds, not their amplitude: at the default 50%
   overlap the sine keeps the level steady (sin² + cos² = 1), where a triangle dipped 20 times a second and
   was heard as a beat. A scheduler fills 300 ms ahead on a 100 ms `setTimeout` so timing doesn't depend on the
   main thread.

Key up (unless the pedal holds it) fades the cloud and plays the sample's tail from loop-out: the "w" at the end
of the meow. A tap released before loop-in just plays the whole meow once. Pedal, key and voice rules follow a
real piano: the pedal catches notes already down, and pedal-up releases only notes whose keys are up.

## Song links

A take is packed into the URL fragment (`#song=…`, never sent to a server) like a player-piano roll:

- Header: format version, loop points, grain settings, tuning, the song's name.
- One record per note, pedal change, wheel point or loop change, in time order. Note starts in 5 ms ticks,
  held lengths in 10 ms steps, the key as one byte (note + octave).
- Wheel drags are simplified with Ramer–Douglas–Peucker to within 4 cents; a wheel release is one record and
  playback rebuilds the spring-back.
- Columns (ops, times, keys, lengths, bends, loops) are stored apart as varints so deflate finds the patterns.

Links stop at 8,000 characters (what chat apps reliably pass); about five minutes of busy playing. A longer
take's link keeps its last part, cut cleanly: `song.js slice()` restarts the song as it stood at the cut
(pedal, wheel, notes still sounding). The same function lets the seek bar start playback mid-song. Older
link versions still open (`unpack` reads versions 1–3).

## MIDI

- **Reading** (`fromMidi`): parses format 0 and 1 files: running status, tempo maps (and SMPTE timing),
  velocity-0 note-offs, sysex skipped. Each track-and-channel with notes is an instrument; channel 10 is
  drums, off by default. Notes outside C2–C8 fold by octaves. Since voices are keyed by key name, two notes of
  the same pitch class in different octaves get different keys (`keyFor`). Each note keeps its velocity. The song's
  name comes from a track without notes (the conductor track) if there is one.
- **Writing** (`toMidi`): one track, 1 tick = 1 ms, notes with velocity (100 where a note has none), CC64 pedal, pitch bend at ±2 semitones. Settings
  and name ride along as text events starting `meowpiano`, so a saved file reopens with the same sound.
- **Live input** (`vendor/midi-in.js`, the `midi-in` module shared with Goob Nonna, copied in at the version
  `package.json` pins): note on/off with velocity, CC64, pitch bend into the same paths as the computer keys.
  On/off is remembered in `localStorage`.
- **Velocity.** Each voice plays through its own gain, `velocity^1.3` (no velocity = full level, so the
  computer keys sound as they always did). Velocity is recorded, saved to MIDI, and carried in links as one
  byte a note in its own column, which is empty when no note has one.

## Testing and deploy

- `npm test`: Vitest on the pure modules: link round-trips (including a generated five-minute "expressive"
  piece that must fit in a link), MIDI parsing of a hand-built multi-track file, the Canon file, DSP.
- `npm run test:e2e`: Playwright at desktop and phone size against the real page, with a stand-in MIDI
  device, generated MIDI files and axe accessibility checks on both pages.
- Pushing to `main` runs both in GitHub Actions (the shared workflow in
  [csciuto/app-template](https://github.com/csciuto/app-template)); only if they pass is the site stamped with
  a version and published to GitHub Pages.

## Known limits

- The computer keys and the mouse play at one loudness; only MIDI carries velocity.
- The wheel bends ±2 semitones; MIDI files with wider bend ranges are squeezed into that.
- Laptop keyboards register only a few keys at once (hardware), so big chords need the pedal or a MIDI keyboard.
- Help clips are silent (animated WebP has no audio). There are two sets, desktop and phone; both need
  re-recording when the controls they show change.
