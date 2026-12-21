# Vice City Demo v2-M4 — Audio Production System (Foley bank + adaptive layered score + mix bus)

Scope: audio layer only (`index.html`). M1 visuals/performance, M2 UI/settings/pause, M3 mission chain are untouched in behaviour.
`__demo.version` stays `1.0.0`; all pre-existing debug handles and `state().radio / muted / rpm` semantics are preserved.
All evidence below comes from the headless-shell bench (`test/lib.mjs startChrome`, no sound card). "Audible" means an
`AnalyserNode` after the real graph measured RMS/peak energy - no subjective listening claim is made.

## 1. Architecture

```
engine (3 osc, unchanged) -> engFilter -> engGain -> engineBus ----
sea + wind beds -> seaGain/windGain -> ambientBus -> ambientSend -+
music stems (6) -> layerGain[] -> layerFilter[] -> radioFilter -> radioGain -> musicDuck -> mixSum
                                  arp also -> delay(0.3s, fb .35, wet .35) -> layerGain.arp  (classic synthwave echo)
radioGain -> musicSend -+
sfxBus -> sfxSend --------+-> reverbIn -> ConvolverNode (procedural 1.5 s stereo IR) -> reverbReturn -> mixSum
ambientBus -> ambientSend-+
foley: ui/tire persistent pooled voices -> sfxBus ; world/spatial slot gains -> sfxBus or HRTF PannerNode x2 -> sfxBus
all buses -> mixSum(0.9) -> DynamicsCompressor(-16 dB, knee 20, 3.2:1, 8 ms, 240 ms) -> master fader (vol.master / M) -> Analyser -> destination
```

* **Master compressor**: `DynamicsCompressorNode`, live in the graph (`mixStats().compressor`; bench verifies kind/params/reduction).
* **Reverb send**: `ConvolverNode` with a deterministic procedural 1.5 s stereo impulse (12 ms pre-delay, decay 4.4, three early taps).
  Sends: music 0.20 (post `radioGain`), sfx 0.14, ambient 0.10; return 0.55. (Single short "sunset boulevard" space - driving theme; no indoor space.)
* **Duck**: `musicDuck` GainNode after `radioGain` (so `actual.music = radioGain.gain.value` keeps the M2 meaning).
  Attack 18 ms, hold + release per cue; `collision_light/medium/heavy` duck 0.22/0.42/0.58; `shutter` 0.18, `postcard` 0.14,
  `stage` 0.20, `complete` 0.34, `fail` 0.30, `countdown_warn` 0.12. Exposed as `mixStats().duck` / `layers().duck`.
  Also callable directly: `__demo.audio.duck(amount, holdMs, releaseMs)`.
* **Spatial**: two shared `PannerNode`s with `panningModel='HRTF'`, `distanceModel='inverse'`, refDistance 12, maxDistance 220,
  rolloff 0.8. Spatial cues (collision_light/medium/heavy, gull_cry) land in the 4-slot spatial pool and pan from their world x/y/z
  relative to the `AudioListener` (camera pose written only when it moves). Other world cues are stereo/mono on `sfxBus`.
* **Ambient**: original sea bed (noise -> LPF 420 Hz + 0.11 Hz LFO, existing `seaGain` curve) + new wind bed (noise -> band-pass 520 Hz,
  LFO, gain follows speed/throttle) + sparse pooled accents (`gull_cry`, `wave_crash`, `wind_gust`, `palm_rustle`) only while actually driving.
* **Pause/resume**: unchanged M2 mechanism (`audio.pause()` suspends the AudioContext, `audio.resume()` resumes).

## 2. Foley bank (SL-AUD-01/05) - 32 named cues, 43 baked variants

Buffers are synthesised lazily on first use by a seeded PRNG (`m4Seed('vc-m4:name:variant')`) and cached forever as `AudioBuffer`s
(no network audio). All buffers are normalised to a 0.92 full-scale ceiling; playback applies base level x random gain jitter.
UI + tire are pre-warmed at `audio.init()` (11 variants, first user gesture only -> autoplay-safe); world/spatial buffers are baked on first trigger.

| cue | var | dur (s) | pool | level | pitch jitter | gain jitter | duck |
|---|---|---|---|---|---|---|---|
| door_open | 1 | 0.55 | world | 0.80 | +/-0.60 st | +/-1.2 dB | - |
| door_close | 1 | 0.45 | world | 0.90 | +/-0.60 st | +/-1.2 dB | - |
| gear_shift | 2 | 0.30/0.34 | world | 0.75 | +/-0.80 st | +/-1.5 dB | - |
| handbrake_up | 1 | 0.52 | world | 0.72 | +/-0.50 st | +/-1.5 dB | - |
| handbrake_release | 1 | 0.30 | world | 0.82 | +/-0.50 st | +/-1.5 dB | - |
| tire_squeal (loop) | 1 | 1.40 | tire | 0.62 | +/-0.30 st | +/-1.2 dB | - |
| tire_chirp | 1 | 0.32 | tire | 0.55 | +/-0.70 st | +/-1.5 dB | - |
| collision_light | 3 | 0.24/0.28/0.22 | spatial | 0.85 | +/-1.00 st | +/-2.0 dB | 0.22 |
| collision_medium | 3 | 0.42/0.46/0.40 | spatial | 0.95 | +/-1.00 st | +/-2.0 dB | 0.42 |
| collision_heavy | 3 | 0.78/0.86/0.72 | spatial | 1.00 | +/-1.00 st | +/-2.0 dB | 0.58 |
| backfire | 1 | 0.28 | world | 0.65 | +/-0.60 st | +/-1.5 dB | - |
| horn_tap | 1 | 0.32 | world | 0.55 | +/-0.30 st | +/-0.8 dB | - |
| shutter | 2 | 0.42/0.45 | world | 0.85 | +/-0.50 st | +/-1.2 dB | 0.18 |
| postcard | 1 | 0.85 | world | 0.80 | +/-0.30 st | +/-1.0 dB | 0.14 |
| stage | 1 | 0.66 | world | 0.80 | +/-0.20 st | +/-0.8 dB | 0.20 |
| complete | 1 | 1.55 | world | 0.85 | +/-0.08 st | +/-0.5 dB | 0.34 |
| fail | 1 | 1.15 | world | 0.85 | +/-0.10 st | +/-0.6 dB | 0.30 |
| ignition | 1 | 0.44 | world | 0.80 | +/-0.20 st | +/-0.8 dB | - |
| countdown_warn | 1 | 0.42 | world | 0.80 | +/-0.10 st | +/-0.5 dB | 0.12 |
| countdown_tick | 1 | 0.10 | world | 0.70 | +/-0.30 st | +/-1.0 dB | - |
| tick | 1 | 0.07 | ui | 0.50 | +/-0.30 st | +/-1.0 dB | - |
| ui_click | 2 | 0.06/0.07 | ui | 0.62 | +/-0.40 st | +/-1.0 dB | - |
| ui_hover | 1 | 0.05 | ui | 0.32 | +/-0.40 st | +/-1.2 dB | - |
| ui_toggle_on | 1 | 0.15 | ui | 0.58 | +/-0.30 st | +/-0.8 dB | - |
| ui_toggle_off | 1 | 0.15 | ui | 0.58 | +/-0.30 st | +/-0.8 dB | - |
| ui_open | 1 | 0.24 | ui | 0.55 | +/-0.30 st | +/-1.0 dB | - |
| ui_close | 1 | 0.22 | ui | 0.52 | +/-0.30 st | +/-1.0 dB | - |
| ui_deny | 1 | 0.22 | ui | 0.60 | +/-0.20 st | +/-0.6 dB | - |
| gull_cry | 3 | 0.68/0.82/0.60 | spatial | 0.60 | +/-1.20 st | +/-2.2 dB | - |
| wave_crash | 1 | 2.60 | world | 0.55 | +/-0.30 st | +/-1.2 dB | - |
| wind_gust | 1 | 2.30 | world | 0.50 | +/-0.35 st | +/-1.2 dB | - |
| palm_rustle | 1 | 1.40 | world | 0.45 | +/-0.40 st | +/-1.5 dB | - |

Per-play jitter is uniform in `[-pitch,+pitch]` semitones (playbackRate = 2^(st/12)) and `[-gainDb,+gainDb]` dB; a guard nudges the
roll if two consecutive plays of the same cue would otherwise be identical. Every play returns a record with `variant, pitchSemitones,
pitchRatio, gainDb, gain, voice, pool, sourceMode, ok`.

Runtime wiring (events -> cues):
`exitCar -> door_open`, `enterCar -> door_close`, handbrake edge -> `handbrake_up/release`, virtual gear thresholds (~6/38/68/102/140 km/h)
-> `gear_shift`, tyre heat > 0.12 & speed > 4.5 m/s -> `tire_squeal` loop (gain follows heat) else released, wall impact -> `playImpact`
(`collision_light` <6.5, `collision_medium` <11, `collision_heavy` >=11, spatial at hit x/y/z), hold-E progress -> 10 x `tick`, countdown
<=10 s -> `countdown_warn` + `countdown_tick` each remaining second, `takePostcard -> sfx('shutter') + postcard chime (delay 0.16 s)`,
`clearDriftStage -> sfx('stage')`, `completeMission -> sfx('complete')`, `failMission -> sfx('fail')`, mission start -> `sfx('ignition')`,
radio toggle -> `ui_toggle_on/off`, delegated UI click/hover/slider input -> `ui_click / ui_hover / ui_toggle_* / tick`, panel open/close ->
`ui_open / ui_close`. `audio.sfx(name)` now funnels the M3 names through the same `audio.play(cue)` pipeline while keeping the exact
`sfxLog` contract (`last.name`, count, 24-item history, logged even while the context is suspended).

## 3. Adaptive layered score (SL-AUD-03) - one theme, six stems

Theme unchanged: 100 BPM, Am-F-C-G (`roots [45,41,48,43]`, chords `[57,60,64] [53,57,60] [60,64,67] [55,59,62]`, 64-step / 4-bar loop),
same old pattern for kick/snare/hat/bass/arp/pad. New stems: **lead** (eighth-note chord-tone hook) and **pulse** (16th-note octave stabs).
All stems feed their own `layerGain` + `layerFilter` (lowpass cutoff per layer, state dependent). Targets (post-filter, pre music fader):

| state | pad | bass | drums | arp | lead | pulse | active stems | cutoffs pad/bass/arp/lead/pulse (Hz) |
|---|---|---|---|---|---|---|---|---|
| title | 1.00 | 0 | 0 | 0.22 | 0 | 0 | 2 | 760/420/1400/2200/2600 |
| cruise | 1.00 | 1.00 | 0.90 | 0.90 | 0 | 0 | 4 | 900/480/2600/2600/3000 |
| drift | 0.95 | 1.00 | 1.00 | 1.00 | 1.00 | 0 | 5 | 1100/520/4200/5200/3000 |
| tension | 0.90 | 1.00 | 1.00 | 0.85 | 0.60 | 1.00 | 6 | 1050/560/3800/4200/3400 |
| debrief (outro + debrief) | 1.00 | 0.55 | 0 | 0.80 | 0.55 | 0 | 4 | 1100/520/3200/3800/3000 |
| failed | 0.80 | 0.25 | 0 | 0.12 | 0 | 0 | 3 | 560/300/900/1200/2400 |

State selection (`audio.resolveState()`): `ui.state==='playing'` -> mission running & `timeLeft<=15` => `tension`; else drive drift heat
`>0.22` => `drift`; else `cruise`. `outro`/`debrief` => `debrief`; `failed` => `failed`; `title`/`boot` => `title`; `paused` keeps the last
state (context is suspended). Worklet-free lookahead scheduler (120 ms timer, 0.36 s lookahead, pre-baked `SCORE_PATTERN[64]`).
`refreshMix()` runs each frame (string compare only) so state changes apply even while the mission clock freezes.
`__demo.audio.forceState(name|null)` is an additive debug override; the bench's layer evidence uses real game states only (`forced:null`).

## 4. Voice pools & node governance (SL-AUD-04)

* **Score**: fixed pool of persistent nodes created once at `audio.init()`: 6 pad saw voices, 2 bass, 3 arp (+delay send), 2 lead, 2 pulse,
  kick osc, snare body osc, snare noise + band-pass, 2 hat noise + high-pass; noise comes from one shared 2 s buffer.
  Per note the scheduler only writes `frequency / playbackRate / gain envelope` on existing nodes -> **0 new AudioNodes per beat**.
  (Trimmed from the first prototype: 12 -> 6 pad oscillators, 3 -> 2 HRTF panners, pattern pre-baked, wind/listener param writes cached.)
* **Foley**: 4 pools, fixed capacity 25 voices total - `ui` 9 persistent looping voices (one per baked variant), `tire` 2 persistent
  looping voices, `world` 10 slots, `spatial` 4 slots. UI/tire retrigger = gain envelope + playbackRate on an existing voice -> 0 nodes.
  World/spatial slots own a persistent `GainNode` (+ shared panner for spatial); because an `AudioBufferSourceNode` is single-use and
  cannot be restarted, each world/spatial trigger starts one fresh `BufferSource` into its slot (`sourceMode:
  'pooled-slot+one-shot-buffersource'`). Slots are never added; if all slots are busy the oldest tail is stolen. UI/tire buffers are
  steady-carrier periodic waveforms (integer cycles over the loop length) so retriggering at any loop phase is phase-continuous.
* **Init node budget**: 131 nodes once per AudioContext (Gain 74, DynamicsCompressor 1, Analyser 3, Biquad 11, Oscillator 22,
  BufferSource 16, Convolver 1, Delay 1, Panner 2).
* **Measured 30 s budget** (`test/m4_audio.mjs` window A5a, real full-throttle drive to 198 km/h, 5th gear, cues triggered:
  gear_shift, gull_cry, wind_gust, palm_rustle): **7 new AudioNodes = 7 BufferSourceNodes only** (0 Gain, 0 Osc, 0 Biquad, 0 other).
  Global prototype instrumentation and the in-page counter agree (7 == `nodeStats().sinceMark`).
* **Measured old implementation**: `git HEAD 1d18868` (v2-M3) loaded as a temporary copy through the same headless-shell bench,
  `#start` -> 30 s with radio on: **1659 new nodes** (Gain 578, Biquad 503, Osc 453, BufferSource 125; `legacy-nodes.json`).
  The player report (604 Gain / 519 Biquad / 469 Osc) is the same order. New 7 vs measured old 1659 -> ~237x fewer nodes in this window;
  old total excludes foley simply because it had none.
* **No leak**: after `stopAll()` active = 0, looping = 0; pools stay allocated == capacity == 25 (ui 9/9, tire 2/2, world 10/10,
  spatial 4/4), no Gain/Osc/Biquad nodes created by the leak probe; one-shot sources are disconnected on slot reuse and stop by themselves.
  After baking all 43 variants, a repeat of every cue adds exactly 32 BufferSources (world/spatial variants; the 11 ui/tire repeats add 0)
  and no Gain/Osc/Biquad; 3 further seconds of driving add only 4 more BufferSources.

## 5. Debug API (additive)

Existing handles are unchanged (`audioState()`, `sfxState()`, `state().audioMix`, `mission`, ...). New: `__demo.audio` =
`{ cues, cueNames, profiles, play(name,opts), playImpact, stop, stopAll, active, voiceStats, duck(amount,holdMs,releaseMs), layers,
mixStats, nodeStats, mark, meter, lastPlays, forceState, selfTest }`.
* `cues()`: manifest (name, group, variants, durations, loop, pool, spatial, level, jitter ranges, duck, buffersCached, generated).
* `layers()`: `{state, forced, names, target{}, actual{}, cutoffTarget{}, cutoffActual{}, active[], musicFilterCutoff, musicBus, duck}`.
* `mixStats()`: state, profile, actual gains, layers, duck, compressor, reverb, panners, nodes, voices, active, loops, drive
  (`gear, kmh, driftHeat, handbrake`), ambient counters, buffers, live `meters {master,music,sfx}`.
* `meter()`: peak/RMS from AnalyserNodes after master, after duck (music) and on sfxBus.
* `mark()` / `nodeStats()`: node counters by type (total, sinceMark, initTotal, runtimeCreated, buffersGenerated, per-beat/trigger budgets).
* `forceState(name|null)`: debug-only layer override.
* `selfTest()`: async, OfflineAudioContext render of all 43 cue variants + 6 state profiles (32 steps / 4.8 s) + 6 solo stems
  (24 steps / 3.6 s), returns per-cue `{name, duration, peak, rms, over, nan, variants[...]}` and `score {profiles, layers}` + `summary`.

## 6. Waveform self-test results (SL-AUD-02) - `selfTest()`

Sample rate 44100, two consecutive runs in the same page: statistics identical, max abs diff `0` (tolerance 1e-4),
render times 5646 ms / 5438 ms. Summary: 32 cues / 43 variants, `cuePeakMax 0.92`, `cueRmsMin 0.067249`, `cueOver 0`, `cueNan 0`,
`profilePeakMax 0.302821`, `profileRmsMin 0.004998`, `soloPeakMin 0.016418`, `soloRmsMin 0.001134`, score over 0, nan 0; `ok:true`.

| cue | variants | peak | RMS | over | nan | duration(s) |
|---|---|---|---|---|---|---|
| door_open | 1 | 0.920000 | 0.124918 | 0 | 0 | 0.55 |
| door_close | 1 | 0.920000 | 0.162599 | 0 | 0 | 0.45 |
| gear_shift | 2 | 0.920000 | 0.179666 | 0 | 0 | 0.34 |
| handbrake_up | 1 | 0.920000 | 0.133531 | 0 | 0 | 0.52 |
| handbrake_release | 1 | 0.920000 | 0.185096 | 0 | 0 | 0.30 |
| tire_squeal | 1 | 0.920000 | 0.333219 | 0 | 0 | 1.40 |
| tire_chirp | 1 | 0.920000 | 0.351283 | 0 | 0 | 0.32 |
| collision_light | 3 | 0.920000 | 0.101893 | 0 | 0 | 0.28 |
| collision_medium | 3 | 0.920000 | 0.140507 | 0 | 0 | 0.46 |
| collision_heavy | 3 | 0.920000 | 0.144788 | 0 | 0 | 0.86 |
| backfire | 1 | 0.920000 | 0.136079 | 0 | 0 | 0.28 |
| horn_tap | 1 | 0.920000 | 0.181378 | 0 | 0 | 0.32 |
| shutter | 2 | 0.920000 | 0.067249 | 0 | 0 | 0.45 |
| postcard | 1 | 0.920000 | 0.193988 | 0 | 0 | 0.85 |
| stage | 1 | 0.920000 | 0.199505 | 0 | 0 | 0.66 |
| complete | 1 | 0.920000 | 0.175792 | 0 | 0 | 1.55 |
| fail | 1 | 0.920000 | 0.195504 | 0 | 0 | 1.15 |
| ignition | 1 | 0.920000 | 0.216323 | 0 | 0 | 0.44 |
| countdown_warn | 1 | 0.920000 | 0.214619 | 0 | 0 | 0.42 |
| countdown_tick | 1 | 0.920000 | 0.147678 | 0 | 0 | 0.10 |
| tick | 1 | 0.920000 | 0.401849 | 0 | 0 | 0.07 |
| ui_click | 2 | 0.920000 | 0.410787 | 0 | 0 | 0.07 |
| ui_hover | 1 | 0.920000 | 0.511997 | 0 | 0 | 0.05 |
| ui_toggle_on | 1 | 0.920000 | 0.371415 | 0 | 0 | 0.15 |
| ui_toggle_off | 1 | 0.920000 | 0.370440 | 0 | 0 | 0.15 |
| ui_open | 1 | 0.920000 | 0.341594 | 0 | 0 | 0.24 |
| ui_close | 1 | 0.920000 | 0.355338 | 0 | 0 | 0.22 |
| ui_deny | 1 | 0.920000 | 0.468234 | 0 | 0 | 0.22 |
| gull_cry | 3 | 0.920000 | 0.241611 | 0 | 0 | 0.82 |
| wave_crash | 1 | 0.920000 | 0.126111 | 0 | 0 | 2.60 |
| wind_gust | 1 | 0.920000 | 0.135888 | 0 | 0 | 2.30 |
| palm_rustle | 1 | 0.920000 | 0.140636 | 0 | 0 | 1.40 |

(Exact per-cue and per-variant RMS/peak values are in `m4-audio-report.json -> selfTest.cues`; table RMS is the cue aggregate.)

Score offline renders (4.8 s = 2 bars, through the same layer gains/filters/delay/convolver/compressor/master chain):

| profile | peak | RMS | over | nan | active stems |
|---|---|---|---|---|---|
| title | 0.034460 | 0.005005 | 0 | 0 | pad+arp |
| cruise | 0.275500 | 0.021085 | 0 | 0 | pad+bass+drums+arp |
| drift | 0.302821 | 0.022837 | 0 | 0 | pad+bass+drums+arp+lead |
| tension | 0.302670 | 0.022620 | 0 | 0 | pad+bass+drums+arp+lead+pulse |
| debrief | 0.082729 | 0.008694 | 0 | 0 | pad+bass+arp+lead |
| failed | 0.037569 | 0.004998 | 0 | 0 | pad+bass+arp |

Solo stems (3.6 s, drift cutoffs): pad peak 0.035117 / rms 0.005368; bass 0.112118 / 0.011106; drums 0.265848 / 0.019763;
arp 0.030720 / 0.004630; lead 0.022182 / 0.002377; pulse 0.016418 / 0.001134. All over=0, nan=0.

## 7. Live bench results - `node m4_audio.mjs` (final code) -> 36/36 PASS

`m4-evidence/m4-audio-run.txt` + `m4-audio-report.json`. Highlights:
* **A1**: 32 cues / 43 variants; collisions 3/3/3 variants; pools ui 9, tire 2, world 10 slots, spatial 4 slots; before gesture
  nodes 0 / buffers 0; after gesture context running, init nodes 131, 11 pre-warmed buffers, 25/25 voices. 8 sampled cues all
  `ok, voice active, sfx analyser peak > 0.002, master peak > 0.01`: ui_click sfx .5458 / master .4896; door_close .8407/.6548;
  gear_shift .4326/.4638; handbrake_up .3452/.3884; shutter .5956/.5361; collision_heavy .9044/.6006; complete .4730/.4224;
  tire_squeal .5676/.5423. Node deltas: ui_click 0, tire_squeal 0, world/spatial samples +1 each (one-shot BufferSource).
  Jitter pairs (pitch st / gain dB): collision_heavy 0.916/-0.86 vs -0.06/+0.76 (variants 1 vs 0); ui_click -0.274/-0.96 vs
  0.301/+0.78; gear_shift -0.444/+1.34 vs 0.453/-0.10; gull_cry 0.754/-2.07 vs 0.869/-0.58. 60 UI/tick plays + 3 tire loop
  restarts -> 0 new nodes, allocated stays 25.
* **A2**: see section 6 (ok true, peaks <= 1, over 0, nan 0, identical repeat).
* **A3**: real states (`forced:null`):
  target `title [1,0,0,.22,0,0]`, `cruise [1,1,.9,.9,0,0]`, `drift [.95,1,1,1,1,0]`, `tension [.9,1,1,.85,.6,1]`,
  `debrief [1,.55,0,.8,.55,0]`, `failed [.8,.25,0,.12,0,0]` (pad,bass,drums,arp,lead,pulse) - 6 distinct vectors.
  live node gains: title `{pad .9999, bass .0001, drums 0, arp .22, lead 0, pulse 0}`; cruise `{1,1,.9,.9,0,0}`;
  drift `{pad .9529, bass 1, drums .9942, arp .9942, lead .9418, pulse 0}` with live cutoffs arp 3960 Hz / lead 4810 Hz
  (targets 4200 / 5200) during a real handbrake slide (78.2 km/h, driftHeat .779, tire loop active level .679); back to cruise
  on release. tension achieved by real mission countdown `setTimeLeft(12)`: `{pad .9, bass 1, drums 1, arp .85, lead .5998, pulse .9997}`.
  Real mission chain run to completion (3 postcards + real Old Town drift) -> outro/debrief: `{pad 1, bass .55, drums 0, arp .8, lead .55, pulse 0}`,
  result grade S score 4806, lastSfx `complete`; real timeout -> failed `{pad .8001, bass .2502, drums .0002, arp .1202, lead 0, pulse 0}`,
  lastSfx `fail`; `returnToTitle` -> title `{pad .9999, bass .0001, drums 0, arp .22, lead 0, pulse 0}`.
  M3 sfx through the pipeline: full hold -> `lastSfx = shutter`, 10 `tick` cues, `postcard` chime; drift stage clear -> `lastSfx = stage`;
  mission complete -> `lastSfx = complete`; timeout -> `lastSfx = fail`.
  R/M/music: R off -> `state().radio=false`, radioOn=false, music bus 0.14 -> 0.0012; R on -> 0.1387. music 30% -> bus 0.0606
  (target 0.2*0.30=0.06), 70% -> 0.1393. M on -> muted true, master 0; M off -> muted false, master 0.8.
* **A4**: compressor `{DynamicsCompressorNode, threshold -16, knee 20, ratio 3.2, attack 8 ms, release 240 ms, reduction -0.05}`.
  reverb `{ConvolverNode, impulseSec 1.5, channels 2, return .55, send music .20/sfx .14/ambient .10}`.
  panners `{PannerNode, HRTF, count 2, used 8}`. Idle cruise music meter: masterPeak .2031, musicPeak .2158, musicRmsMax .0913,
  sfxPeak ~0. `collision_heavy` live trigger: sfx analyser peak .618, duck gain 1.0 -> **0.42** (min; target level 1-0.58, amount 0.58,
  hold 0.20 s, release 0.22 s) -> 0.9993 after 1.2 s. Manual `duck(0.5, 240 ms, 160 ms)`: actual 0.9994 -> 0.50 -> 0.9985.
  Pause: `__demo.pause()` returns true -> context `suspended`, layer state kept `cruise`; `__demo.resume()` -> `running`, pad gain 1.0.
* **A5**: 30 s driving: max 198 km/h, 5th gear, states seen `[cruise]`, 7 plays (gear_shift, gull_cry, wind_gust, palm_rustle),
  music analyser peak .2682, master .4281, sfx .1796; **global delta 7 nodes: BufferSource 7, everything else 0**; internal
  sinceMark 7; lazyBound no longer applicable (0 per-beat music nodes, 1 BufferSource per world/spatial trigger). Warm-up: all 43
  variants cached; repeat of all cues -> 32 persistent+slot plays (11 ui/tire = 0 nodes; 32 world/spatial = 32 BufferSources),
  sinceMark 32, Gain/Osc/Biquad delta 0; 3 s driving adds 4 BufferSources only (sinceMark 36, totalSlotPlays 36). Leak probe:
  7 voices active/1 looping mid, `stopAll()` returns 7, after 450 ms active 0 / looping 0 / allocated 25 == capacity 25 /
  each pool active 0 & allocated == capacity; the 6 world/spatial cues added 6 BufferSources, 0 Gain/Osc/Biquad.
  Old measured baseline 1659 nodes (see section 4) -> ratio 237x for the 30 s window.
* **A6-pre**: `__demo.errors = []`, console errors/warnings `[]`, version `1.0.0`, radio true, muted false.

## 8. Regression evidence on final code (GPU = headless-shell + `--use-angle=d3d11`, Intel D3D11)

| command (run from `vicecity/test`) | result | evidence |
|---|---|---|
| `node m4_audio.mjs` | 36/36 PASS | `m4-audio-run.txt`, `m4-audio-report.json` |
| `node capture.mjs` | 37/37 PASS; radio `{afterFirstR:false, afterSecondR:true, mutedAfterM:true}`, rpm 900 -> 5711, autoplay errors `[]`, errors `[]` | `capture.txt`, `capture-report.json` |
| `node skid.mjs` (soft) | `pass:true`, driftStartKmh 73.3, errors `[]` | `skid-soft.txt` |
| `node skid.mjs --gpu` | `pass:true`, driftStartKmh 76.3, errors `[]` | `skid-gpu.txt` |
| `node gpu.mjs` | `pass:true`, renderer ANGLE Intel D3D11 vs_5_0; 20 s drive fps min 59 / median 60 / max 61; errors `[]` | `gpu.txt` |
| `node v15.mjs --gpu` | node 19/19 + browser 34/34 PASS | `v15-gpu.txt`, `v15-report.json` |
| `node m1_verify.mjs --gpu` | `allPass:true` (tiers, postFallback, urlFallback, adaptive, cruise, drift, noErrors); adaptive 1.0 -> 0.6 -> 0.63 (pass needs > 0.62); cruise median wall 59.8 fps, min 54.9, maxCalls 115, maxTris 599027; drift median 60.9 fps | `m1-verify-gpu.txt`, `m1-verify-result.json` |
| `node m2_verify.mjs --gpu` | `allPass:true`, 22/22 checks, failed `[]` (includes W4 pause suspend/resume, W5 master/music/engine gains, persistence reload) | `m2-verify-gpu.txt`, `m2-verify-result.json` |
| `node m3_verify.mjs --gpu` | M3 RESULT 33/33 passed (incl. X3g shutter running, X1e complete, X5c fail timeout, retry) | `m3-verify-gpu.txt`, `m3-report.json` |

The regression scripts overwrite tracked scratch outputs (`test/report.json`, `test/shots/*`, `test/m1..m3-evidence/*`,
`test/v15-report.json`). Those files carried uncommitted changes from a parallel session; they were byte-for-byte backed up
before running and restored afterwards (SHA256 re-checked). Only `index.html`, `test/m4_audio.mjs` and `test/m4-evidence/*`
are part of the M4 commit.

## 9. Deviations, decisions and residual risks

* **HRTF scope**: two shared HRTF panner buses for the 4 spatial slots (not one panner per cue). Only collisions + gull cries are
  spatial; other world foley is plain stereo on the sfx bus. The task listed HRTF as optional; this is the budget-conscious form.
* **Single reverb** (short 1.5 s outdoor/sunset impulse) instead of the Saltline two-space (outdoor + indoor) setup; the driving
  theme has no interior space. Delay-echo from the old radio is kept for the arp stem.
* **World/spatial one-shot sources**: `AudioBufferSourceNode` cannot be replayed; the pool reuses slot GainNodes/panners and
  allocates exactly one BufferSource per non-loop world/spatial trigger. UI/tire remain zero-allocation persistent voices.
  This is why the 30 s window is 7 nodes (not literally 0) and why "warm repeat" adds BufferSources only.
* **UI/tire buffer sound design**: steady-carrier periodic buffers (plus play-time gain envelope) are used so a persistent looping
  voice can be retriggered at any phase without silent half-cycles. Consequences: toggle on/off and open/close are dyads/noise
  colours rather than two-step chirps/sweeps; tiny pitch jitter on a looping carrier changes loop phase but not its periodic seam.
* **`sfx('shutter')` + `postcard` chime**: `takePostcard` keeps `sfxLog.last = 'shutter'` (M3 contract) and additionally plays the
  `postcard` cue 0.16 s later through `audio.play` (not logged in sfxLog). `complete`, `stage`, `fail`, `ignition` unchanged names.
* **No human listening in headless**: waveform metrics, live AnalyserNode peaks and node/gain state are the evidence. Subjective
  mix balance/loudness was tuned only by numbers (cue normalization .92, layer targets, compressor settings) and should get one
  human listen before release.
* **m1_verify adaptive recovery is marginal on this machine** (GPU upMs 17.3 / downMs 18.4 around a 16.7 ms vsync): the final
  passing run ended at 0.63 (needs > 0.62) after reaching 0.90. Audio per-frame work was trimmed to keep it off the frame budget
  (pre-baked pattern, 6 pad voices, 2 panners, cached wind/listener writes, 120 ms lookahead timer). A heavily loaded machine can
  still make this existing M1 heuristic flaky; a re-run may be needed (it passed on the final code: allPass true).
* Engine timbre/formula, RPM mapping, R/M toggles, music volume fader location (`radioGain`), pause suspend/resume and the
  `'1.0.0'` version string are intentionally unchanged.
