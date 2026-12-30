# guitar-practice

**Try it live (free, 100% in your browser):** https://guitar-practice-5f2.pages.dev/

A personal practice player for guitar. Open a recording, slow it down without changing the pitch, loop a few bars, and follow a tab that moves with the audio.

It runs entirely in the browser. Audio and tab files are read on the device and are never uploaded.

## What it does

**Practice player**

- Opens MP3, M4A and WAV files by drag and drop or the file picker.
- Waveform with an overview strip, zoom, and a playhead you can click to move.
- Speed from 50% to 125% in 5% or 1% steps. The pitch stays the same.
- A-B loop with handles on the waveform. Loop ends snap to bars or beats found in the recording. The loop plays until stopped, or 2, 4 or 8 times.
- Saved loops per recording.
- Speed, loop, saved loops and bar-line fixes are remembered per recording in the browser.

**Tab view**

- Opens Guitar Pro (.gp, .gp3, .gp4, .gp5, .gpx) and MusicXML (.xml, .musicxml, .mxl) and shows tab with standard notation.
- A cursor follows the audio and the page scrolls with it.
- To line the tab up with the recording: click a bar in the tab, move the playhead to where that bar starts in the recording, and press T. One point is enough when the recording keeps the written tempo. Add more points where it drifts.
- Click a note to jump there. Drag across bars to loop them.
- Once the tab is lined up, the bar lines on the waveform come from the tab.

"Open the sample" on the start screen loads a short piece with its tab already lined up.

## Run it

Needs Node 22.18 or newer.

```sh
npm install
npm run dev      # development server with reload
npm run serve    # production build, then serve it
```

Both listen on `http://127.0.0.1:5173` only.

### Open it over the tailnet

On the devbox, bind the server to the Tailscale address:

```sh
HOST=$(tailscale ip -4) npm run serve
```

Then open `http://devbox:5173` (or the full `devbox.<tailnet>.ts.net` name, or the 100.x address) from any device on the tailnet. `PORT=5200` changes the port.

Do not use `HOST=0.0.0.0`: the devbox has a public address and that would expose the server on it. Bound to the Tailscale address, it is reachable from the tailnet only.

Plain `http` is fine. The player avoids browser features that need `https`, so it works the same over the tailnet as on `localhost`.

Each browser keeps its own remembered settings, so loops saved on the laptop do not appear on the tablet.

## Keyboard

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Left / Right | Back or forward one bar (Shift: one beat) |
| Home | Back to the start, or to the loop start |
| [ and ] | Set the loop start / end at the playhead |
| L | Loop on or off |
| Esc | Remove the loop |
| - and = | Slower / faster by 5% (Shift: 1%) |
| 0 | Full speed |
| S | Snap to bars, beats or nothing |
| T | Line the selected tab bar up with the playhead |
| ? | Show the shortcut list |

On the waveform: click to move the playhead, drag to mark a loop, double-click a bar to loop it, Ctrl + scroll (or pinch) to zoom, Shift + scroll (or swipe sideways) to pan.

## Choices

### Slowing down: Rubber Band

Time-stretching uses [Rubber Band](https://breakfastquay.com/rubberband/) 3.3 compiled to WebAssembly ([rubberband-wasm](https://github.com/Daninet/rubberband-wasm)), with its "finer" (R3) engine in real-time mode.

The other candidate was SoundTouch. SoundTouch stretches by cutting the signal into short pieces and overlapping them. That is cheap, but at half speed sustained guitar notes and chords pick up a flutter or a doubled attack, which is exactly the range this player is for. Rubber Band's R3 engine works on the spectrum at several resolutions at once, which keeps chords steady and pick attacks single at 50%.

Measured on the devbox: R3 stretches 11 times faster than real time at 50% speed, so there is plenty of room. Click positions in a test signal stayed within 5 ms of where they should be, with no drift. If a slow device cannot keep up, the player switches to Rubber Band's lighter "faster" (R2) engine for that recording and says so.

At 100% the stretcher is bypassed and the audio plays untouched.

### Bars and beats: Beat This!

Bar and beat positions come from [Beat This!](https://github.com/CPJKU/beat_this) (Foscarin, Schlüter and Widmer, ISMIR 2024), which finds beats and downbeats together. The file `public/models/beat-this-small.onnx` (10 MB) is the authors' small checkpoint `small0` exported to ONNX and run in the browser with onnxruntime-web. Analysis takes a few seconds per minute of audio and happens once per recording; the result is kept in the browser.

`scripts/export-beat-model.py` rebuilds the model file. It is not needed to run the app.

When the tracker gets it wrong, "Fix bar lines" sets the beats per bar and shifts the bar lines by a beat.

### Tab: alphaTab

[alphaTab](https://alphatab.net) reads the tab files and draws them. Its own synthesiser is switched off: the recording is the only sound, and the cursor is driven from the audio position.

## Development

```sh
npm test            # unit tests (vitest)
npm run typecheck
npm run lint
npm run build
```

The same four checks run on GitHub for every pull request and every push to `main` (`.github/workflows/ci.yml`, Node 26.13.1).

Where things are:

- `src/audio` – playback engine, the time-stretch worker, loop path maths, waveform peaks
- `src/beats` – resampling, mel spectrogram, the beat model worker, bar and beat grid
- `src/tab` – alphaTab view, score timeline, tab-to-audio sync
- `src/session`, `src/tab/tabState.ts`, `src/practice` – the three state reducers (opening a recording, opening a tab, practice settings) with their transition tests
- `src/storage` – what is remembered per recording
- `src/ui` – waveform and controls

`public/font` and `public/soundfont` are copied in from alphaTab on every dev start and build, and are not committed.

### The sample

The sample piece is written in `scripts/make-sample.ts`, which produces the Guitar Pro file, the MusicXML file and a synthesised recording:

```sh
FFMPEG=/path/to/ffmpeg npm run make-sample
```

`ffmpeg` is only needed for the MP3. Without `FFMPEG` the script uses `ffmpeg` from the `PATH`.

Use only recordings and tabs you made or have the right to use. Do not add downloaded commercial material to this repository.

## Licences

- This project: GPL-2.0-or-later (see `LICENSE`), because Rubber Band is GPL.
- Rubber Band and rubberband-wasm: GPL-2.0-or-later.
- alphaTab: MPL-2.0. Bravura music font: SIL Open Font License.
- Beat This! model and code: MIT.
- onnxruntime-web: MIT. lucide icons: ISC.
- The sample piece and its recording (`public/sample`): CC0.
