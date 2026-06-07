// =====================================================================
// DAW — Estación de Audio
// Web Audio API multipista con clips, efectos, mixer y export WAV
// =====================================================================

const $ = (id) => document.getElementById(id);

const toast = (msg, type = '') => {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast' + (type ? ' toast--' + type : '');
  el.hidden = false;
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.hidden = true; }, 2500);
};

// =====================================================================
// STATE
// =====================================================================
const state = {
  tracks: [],          // { id, name, type, color, gainNode, panNode, mute, solo, clips: [] }
  bpm: 120,
  isPlaying: false,
  isRecording: false,
  isLooping: true,
  currentTime: 0,      // seconds
  startTime: 0,        // performance.now() cuando arrancó el play
  scheduledUntil: 0,   // hasta dónde hemos agendado notas
  pixelsPerSecond: 60, // zoom
  duration: 30,        // visible en el timeline
  selectedTrackId: null,
  selectedClipId: null,
  audioCtx: null,
  masterGain: null,
  nextClipId: 1,
  nextTrackId: 1,
};

const TRACK_COLORS = [
  '#ff2e63', '#00fff0', '#4d8eff', '#ff8a1a',
  '#4ade80', '#ffd23f', '#8b5cf6', '#ff69b4',
  '#06b6d4', '#f97316', '#84cc16', '#a855f7',
];

const TRACK_TYPES = [
  { id: 'audio', name: 'Audio', icon: '🎵' },
  { id: 'synth', name: 'Synth', icon: '🎹' },
  { id: 'drums', name: 'Drums', icon: '🥁' },
];

// =====================================================================
// AUDIO CONTEXT
// =====================================================================
function getCtx() {
  if (!state.audioCtx) {
    state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    state.masterGain = state.audioCtx.createGain();
    state.masterGain.gain.value = 0.8;
    state.masterGain.connect(state.audioCtx.destination);
  }
  if (state.audioCtx.state === 'suspended') state.audioCtx.resume();
  return state.audioCtx;
}

// =====================================================================
// TRACKS
// =====================================================================
function addTrack(type = 'audio', name = null) {
  const ctx = getCtx();
  const id = state.nextTrackId++;
  const typeDef = TRACK_TYPES.find(t => t.id === type) || TRACK_TYPES[0];
  const t = {
    id,
    name: name || (typeDef.name + ' ' + id),
    type,
    color: TRACK_COLORS[(id - 1) % TRACK_COLORS.length],
    mute: false,
    solo: false,
    volume: 0.8,
    pan: 0,
    gainNode: ctx.createGain(),
    panNode: ctx.createStereoPanner ? ctx.createStereoPanner() : null,
    analyser: ctx.createAnalyser(),
    clips: [],
  };
  t.analyser.fftSize = 256;
  t.gainNode.gain.value = t.volume;
  if (t.panNode) t.panNode.pan.value = t.pan;
  // Cadena: gainNode → panNode → analyser → masterGain
  t.gainNode.connect(t.panNode || t.gainNode);
  if (t.panNode) t.panNode.connect(t.analyser);
  else t.gainNode.connect(t.analyser);
  t.analyser.connect(state.masterGain);

  state.tracks.push(t);
  if (!state.selectedTrackId) state.selectedTrackId = id;
  renderTracks();
  renderTimeline();
  renderMixer();
  toast(`Track "${t.name}" creada`, 'success');
  return t;
}

function removeTrack(id) {
  const idx = state.tracks.findIndex(t => t.id === id);
  if (idx === -1) return;
  const t = state.tracks[idx];
  // Detener scheduled sources
  t.clips.forEach(c => { if (c.source) try { c.source.stop(); } catch(e) {} });
  t.gainNode.disconnect();
  if (t.panNode) t.panNode.disconnect();
  t.analyser.disconnect();
  state.tracks.splice(idx, 1);
  if (state.selectedTrackId === id) state.selectedTrackId = state.tracks[0]?.id || null;
  renderTracks();
  renderTimeline();
  renderMixer();
}

function setTrackVolume(id, vol) {
  const t = state.tracks.find(x => x.id === id);
  if (!t) return;
  t.volume = vol;
  t.gainNode.gain.value = t.mute ? 0 : vol;
  renderMixer();
}

function setTrackPan(id, pan) {
  const t = state.tracks.find(x => x.id === id);
  if (!t || !t.panNode) return;
  t.pan = pan;
  t.panNode.pan.value = pan;
}

function toggleMute(id) {
  const t = state.tracks.find(x => x.id === id);
  if (!t) return;
  t.mute = !t.mute;
  applyMuteSolo();
  renderTracks();
  renderMixer();
}

function toggleSolo(id) {
  const t = state.tracks.find(x => x.id === id);
  if (!t) return;
  t.solo = !t.solo;
  applyMuteSolo();
  renderTracks();
  renderMixer();
}

function applyMuteSolo() {
  const anySolo = state.tracks.some(t => t.solo);
  state.tracks.forEach(t => {
    const effective = (anySolo ? t.solo : true) && !t.mute;
    t.gainNode.gain.value = effective ? t.volume : 0;
  });
}

// =====================================================================
// CLIPS
// =====================================================================
function addClip(trackId, opts) {
  const t = state.tracks.find(x => x.id === trackId);
  if (!t) return null;
  const clip = {
    id: state.nextClipId++,
    trackId,
    name: opts.name || 'Clip',
    start: opts.start || 0,        // segundos
    duration: opts.duration || 1,  // segundos
    type: opts.type || t.type,
    // audio
    buffer: opts.buffer || null,
    // synth
    waveform: opts.waveform || 'sine',
    frequency: opts.frequency || 440,
    // drum
    drumPattern: opts.drumPattern || null,
    // effects
    gain: opts.gain != null ? opts.gain : 1.0,
    pitch: opts.pitch || 1.0,
    startOffset: opts.startOffset || 0,
  };
  t.clips.push(clip);
  renderTimeline();
  return clip;
}

function removeClip(trackId, clipId) {
  const t = state.tracks.find(x => x.id === trackId);
  if (!t) return;
  t.clips = t.clips.filter(c => c.id !== clipId);
  if (state.selectedClipId === clipId) state.selectedClipId = null;
  renderTimeline();
  renderEditor();
}

function getClip(trackId, clipId) {
  const t = state.tracks.find(x => x.id === trackId);
  if (!t) return null;
  return t.clips.find(c => c.id === clipId);
}

// =====================================================================
// TRANSPORT
// =====================================================================
function play() {
  if (state.isPlaying) return;
  const ctx = getCtx();
  state.isPlaying = true;
  state.startTime = ctx.currentTime - state.currentTime;
  state.scheduledUntil = state.currentTime;
  $('btnPlay').classList.add('is-playing');
  scheduleLoop();
  updatePlayhead();
  toast('▶ Reproduciendo');
}

function pause() {
  if (!state.isPlaying) return;
  state.isPlaying = false;
  // Detener sources activos
  state.tracks.forEach(t => t.clips.forEach(c => { if (c.source) { try { c.source.stop(); } catch(e) {} c.source = null; } }));
  $('btnPlay').classList.remove('is-playing');
  toast('⏸ Pausa');
}

function stop() {
  pause();
  state.currentTime = 0;
  state.scheduledUntil = 0;
  updatePlayhead();
  updateTimeDisplay();
}

function toggleRecord() {
  state.isRecording = !state.isRecording;
  $('btnRecord').classList.toggle('is-recording', state.isRecording);
  toast(state.isRecording ? '⏺ Grabando' : '⏹ Stop record');
}

function toggleLoop() {
  state.isLooping = !state.isLooping;
  $('btnLoop').classList.toggle('transport__btn--active', state.isLooping);
  toast('Loop ' + (state.isLooping ? 'ON' : 'OFF'));
}

function updateTimeDisplay() {
  const s = state.currentTime;
  const min = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.floor((s % 1) * 1000);
  $('timeDisplay').textContent =
    String(min).padStart(2, '0') + ':' +
    String(sec).padStart(2, '0') + '.' +
    String(ms).padStart(3, '0');
}

function updatePlayhead() {
  const ph = $('playhead');
  if (ph) ph.style.left = (state.currentTime * state.pixelsPerSecond) + 'px';
}

// Scheduler principal: cada 100ms agenda clips que van a sonar pronto
function scheduleLoop() {
  if (!state.isPlaying) return;
  const ctx = getCtx();
  const lookAhead = 0.2; // 200ms
  state.scheduledUntil = ctx.currentTime - state.startTime;

  state.tracks.forEach(t => {
    t.clips.forEach(clip => {
      const clipStart = clip.start;
      const clipEnd = clip.start + clip.duration;
      // Si el clip está en el rango de "lo que viene"
      if (clipEnd > state.scheduledUntil && clipStart < state.scheduledUntil + lookAhead + 1) {
        scheduleClip(t, clip, state.scheduledUntil);
      }
    });
  });

  // Update time + playhead
  const elapsed = ctx.currentTime - state.startTime;
  if (state.isLooping && elapsed >= state.duration) {
    state.startTime = ctx.currentTime;
    state.currentTime = 0;
  } else {
    state.currentTime = elapsed;
  }
  updateTimeDisplay();
  updatePlayhead();
  // VU meters
  renderVU();

  setTimeout(scheduleLoop, 50);
}

function scheduleClip(track, clip, fromTime) {
  if (clip.source) return; // ya programado
  const ctx = getCtx();
  const trackTime = ctx.currentTime - state.startTime;
  const when = track.gainNode.context.currentTime + Math.max(0, clip.start - trackTime);
  const offsetInClip = Math.max(0, trackTime - clip.start) + clip.startOffset;
  const remaining = Math.max(0, clip.duration - (trackTime - clip.start));

  if (clip.type === 'audio' && clip.buffer) {
    const source = ctx.createBufferSource();
    source.buffer = clip.buffer;
    source.playbackRate.value = clip.pitch || 1.0;
    const g = ctx.createGain();
    g.gain.value = clip.gain;
    source.connect(g);
    g.connect(track.gainNode);
    try {
      source.start(when, Math.min(offsetInClip, clip.buffer.duration), remaining);
      source.onended = () => { clip.source = null; g.disconnect(); };
      clip.source = source;
    } catch(e) { console.warn('clip start failed', e); }
  } else if (clip.type === 'synth') {
    // Crear oscilador + envelope ADSR
    const osc = ctx.createOscillator();
    osc.type = clip.waveform || 'sine';
    osc.frequency.value = clip.frequency;
    const g = ctx.createGain();
    const now = when;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.4 * clip.gain, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + Math.min(remaining, 0.5));
    osc.connect(g);
    g.connect(track.gainNode);
    try {
      osc.start(now);
      osc.stop(now + Math.min(remaining, 0.5) + 0.05);
      osc.onended = () => { clip.source = null; g.disconnect(); };
      clip.source = osc;
    } catch(e) { console.warn('synth start failed', e); }
  } else if (clip.type === 'drums' && clip.drumPattern) {
    // Kick/snare pattern
    const bpm = state.bpm;
    const beatDur = 60 / bpm;
    const pattern = clip.drumPattern;
    pattern.steps.forEach((step, i) => {
      if (step > 0) {
        const stepTime = when + i * (beatDur / 4);
        scheduleDrumHit(track, step, stepTime, clip.gain);
      }
    });
    clip.source = { drums: true };
  }
}

function scheduleDrumHit(track, type, time, gain = 1) {
  const ctx = getCtx();
  if (type === 1) { // Kick
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(0.001, time + 0.5);
    g.gain.setValueAtTime(0.8 * gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.5);
    osc.connect(g);
    g.connect(track.gainNode);
    osc.start(time);
    osc.stop(time + 0.5);
  } else if (type === 2) { // Snare
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 1000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5 * gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.2);
    noise.connect(filt);
    filt.connect(g);
    g.connect(track.gainNode);
    noise.start(time);
    noise.stop(time + 0.2);
  } else if (type === 3) { // Hat
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3 * gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    noise.connect(filt);
    filt.connect(g);
    g.connect(track.gainNode);
    noise.start(time);
    noise.stop(time + 0.05);
  }
}

// =====================================================================
// RENDER TRACK LIST
// =====================================================================
function renderTracks() {
  const list = $('trackList');
  list.innerHTML = '';
  state.tracks.forEach(t => {
    const el = document.createElement('div');
    el.className = 'track' + (t.id === state.selectedTrackId ? ' track--selected' : '');
    el.style.setProperty('--track-color', t.color);
    el.innerHTML = `
      <div class="track__color" style="background:${t.color}"></div>
      <div class="track__info">
        <div class="track__name">${t.name}</div>
        <div class="track__type">${t.type}</div>
      </div>
      <div class="track__btns">
        <button class="track__btn track__btn--mute ${t.mute ? 'is-on' : ''}" data-act="mute">M</button>
        <button class="track__btn track__btn--solo ${t.solo ? 'is-on' : ''}" data-act="solo">S</button>
        <button class="track__btn" data-act="del" title="Borrar">✕</button>
      </div>
    `;
    el.addEventListener('click', (e) => {
      if (e.target.dataset.act === 'mute') { e.stopPropagation(); toggleMute(t.id); return; }
      if (e.target.dataset.act === 'solo') { e.stopPropagation(); toggleSolo(t.id); return; }
      if (e.target.dataset.act === 'del') { e.stopPropagation(); removeTrack(t.id); return; }
      state.selectedTrackId = t.id;
      state.selectedClipId = null;
      renderTracks();
      renderTimeline();
      renderMixer();
      renderEditor();
    });
    list.appendChild(el);
  });
}

// =====================================================================
// RENDER TIMELINE
// =====================================================================
function renderTimeline() {
  // Ruler
  const ruler = $('timelineRuler');
  ruler.innerHTML = '';
  const rulerWidth = state.duration * state.pixelsPerSecond;
  ruler.style.width = rulerWidth + 'px';
  for (let s = 0; s <= state.duration; s++) {
    const mark = document.createElement('div');
    mark.className = 'ruler-mark' + (s % 5 === 0 ? ' ruler-mark--major' : '');
    mark.style.left = (s * state.pixelsPerSecond) + 'px';
    if (s % 5 === 0) {
      const min = Math.floor(s / 60);
      const sec = s % 60;
      mark.textContent = min + ':' + String(sec).padStart(2, '0');
    }
    ruler.appendChild(mark);
  }
  // Tracks
  const tracks = $('timelineTracks');
  // Quitar tracks antiguos (mantener playhead)
  Array.from(tracks.querySelectorAll('.timeline__track')).forEach(el => el.remove());
  state.tracks.forEach(t => {
    const lane = document.createElement('div');
    lane.className = 'timeline__track';
    lane.style.width = rulerWidth + 'px';
    lane.style.setProperty('--track-color', t.color);
    lane.dataset.trackId = t.id;
    t.clips.forEach(clip => {
      const clipEl = document.createElement('div');
      clipEl.className = 'clip' + (state.selectedClipId === clip.id ? ' clip--selected' : '');
      clipEl.style.left = (clip.start * state.pixelsPerSecond) + 'px';
      clipEl.style.width = (clip.duration * state.pixelsPerSecond) + 'px';
      clipEl.style.setProperty('--track-color', t.color);
      clipEl.style.background = `linear-gradient(180deg, ${t.color} 0%, ${shadeColor(t.color, -30)} 100%)`;
      // Waveform bars
      const wave = document.createElement('div');
      wave.className = 'clip__waveform';
      const barCount = Math.max(4, Math.floor(clip.duration * 8));
      for (let i = 0; i < barCount; i++) {
        const bar = document.createElement('div');
        bar.className = 'clip__wave-bar';
        const h = 0.3 + Math.random() * 0.7;
        bar.style.height = (h * 100) + '%';
        wave.appendChild(bar);
      }
      clipEl.innerHTML = `
        <div class="clip__name">${clip.name}</div>
      `;
      clipEl.appendChild(wave);
      // Handles
      const lh = document.createElement('div');
      lh.className = 'clip__handle clip__handle--left';
      const rh = document.createElement('div');
      rh.className = 'clip__handle clip__handle--right';
      clipEl.appendChild(lh);
      clipEl.appendChild(rh);
      // Click para seleccionar
      clipEl.addEventListener('mousedown', (e) => onClipMouseDown(e, t, clip, clipEl, lh, rh));
      lane.appendChild(clipEl);
    });
    // Click en lane vacía = deseleccionar
    lane.addEventListener('click', (e) => {
      if (e.target === lane) {
        state.selectedClipId = null;
        renderTimeline();
        renderEditor();
      }
    });
    // Doble click en lane = colocar synth note (si es tipo synth)
    lane.addEventListener('dblclick', (e) => {
      if (t.type === 'synth') {
        const rect = lane.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const start = x / state.pixelsPerSecond;
        const note = parseNote($('synthNote').value, parseInt($('synthOctave').value));
        const dur = parseFloat($('synthDur').value);
        addClip(t.id, {
          name: $('synthNote').value + $('synthOctave').value,
          start, duration: dur,
          waveform: $('synthWave').value,
          frequency: note,
          gain: 0.5,
        });
        toast(`Nota ${$('synthNote').value}${$('synthOctave').value} agregada`, 'success');
      } else if (t.type === 'drums') {
        const rect = lane.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const start = x / state.pixelsPerSecond;
        addClip(t.id, {
          name: '🥁 Beat',
          start, duration: 1.0,
          drumPattern: { steps: [1, 0, 3, 0, 2, 0, 3, 0, 1, 0, 3, 0, 2, 3, 3, 0] },
          gain: 0.6,
        });
        toast('Beat de drums agregado', 'success');
      } else {
        // Audio: importar archivo
        state.selectedTrackId = t.id;
        state.selectedClipId = null;
        $('audioFileInput').click();
      }
    });
    tracks.appendChild(lane);
  });
  // Click en ruler = seek
  ruler.onclick = (e) => {
    const rect = ruler.getBoundingClientRect();
    state.currentTime = (e.clientX - rect.left) / state.pixelsPerSecond;
    if (state.isPlaying) {
      const ctx = getCtx();
      state.startTime = ctx.currentTime - state.currentTime;
    }
    updatePlayhead();
    updateTimeDisplay();
  };
  updatePlayhead();
}

function shadeColor(hex, percent) {
  // hex: #rrggbb, percent: -100..100
  let r = parseInt(hex.slice(1, 3), 16);
  let g = parseInt(hex.slice(3, 5), 16);
  let b = parseInt(hex.slice(5, 7), 16);
  r = Math.max(0, Math.min(255, r + Math.round(255 * percent / 100)));
  g = Math.max(0, Math.min(255, g + Math.round(255 * percent / 100)));
  b = Math.max(0, Math.min(255, b + Math.round(255 * percent / 100)));
  return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
}

function parseNote(noteName, octave) {
  const notes = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
  const midi = (octave + 1) * 12 + (notes[noteName] || 0);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// =====================================================================
// CLIP DRAG & RESIZE
// =====================================================================
let dragState = null;
function onClipMouseDown(e, track, clip, el, lh, rh) {
  e.stopPropagation();
  state.selectedClipId = clip.id;
  state.selectedTrackId = track.id;
  renderTimeline();
  renderEditor();
  const startX = e.clientX;
  const startLeft = clip.start;
  const startWidth = clip.duration;
  const isLeft = e.target === lh;
  const isRight = e.target === rh;
  el.classList.add('clip--dragging');

  const onMove = (ev) => {
    const dx = ev.clientX - startX;
    const dt = dx / state.pixelsPerSecond;
    if (isLeft) {
      const newStart = Math.max(0, startLeft + dt);
      const newDur = Math.max(0.1, startWidth - dt);
      clip.start = newStart;
      clip.duration = newDur;
    } else if (isRight) {
      clip.duration = Math.max(0.1, startWidth + dt);
    } else {
      clip.start = Math.max(0, startLeft + dt);
    }
    el.style.left = (clip.start * state.pixelsPerSecond) + 'px';
    el.style.width = (clip.duration * state.pixelsPerSecond) + 'px';
  };
  const onUp = () => {
    el.classList.remove('clip--dragging');
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

// =====================================================================
// RENDER MIXER
// =====================================================================
function renderMixer() {
  const mixer = $('mixer');
  mixer.innerHTML = '';
  state.tracks.forEach(t => {
    const strip = document.createElement('div');
    strip.className = 'mixer-strip';
    strip.innerHTML = `
      <div class="mixer-strip__name" title="${t.name}">${t.name}</div>
      <div class="mixer-strip__vu" data-vu="${t.id}">
        ${Array(8).fill(0).map(() => '<div class="mixer-strip__vu-bar"></div>').join('')}
      </div>
      <div class="fader-wrap" data-fader="${t.id}">
        <div class="fader-track">
          <div class="fader-handle" style="bottom:${t.volume * 100}%"></div>
        </div>
      </div>
      <div class="knob" data-pan="${t.id}" title="Pan: ${t.pan.toFixed(2)}"></div>
      <div class="knob-label">PAN</div>
      <div class="mixer-strip__btns">
        <button class="track__btn track__btn--mute ${t.mute ? 'is-on' : ''}" data-mixer-mute="${t.id}">M</button>
        <button class="track__btn track__btn--solo ${t.solo ? 'is-on' : ''}" data-mixer-solo="${t.id}">S</button>
      </div>
    `;
    mixer.appendChild(strip);

    // Fader drag
    const fader = strip.querySelector(`[data-fader="${t.id}"]`);
    fader.addEventListener('mousedown', (e) => startFaderDrag(e, t.id, fader));
    // Pan knob drag
    const knob = strip.querySelector(`[data-pan="${t.id}"]`);
    knob.addEventListener('mousedown', (e) => startPanDrag(e, t.id, knob));
    // Mute/solo
    strip.querySelector(`[data-mixer-mute="${t.id}"]`).addEventListener('click', () => toggleMute(t.id));
    strip.querySelector(`[data-mixer-solo="${t.id}"]`).addEventListener('click', () => toggleSolo(t.id));
  });
}

function startFaderDrag(e, trackId, fader) {
  e.preventDefault();
  const startY = e.clientY;
  const startVol = state.tracks.find(t => t.id === trackId).volume;
  const onMove = (ev) => {
    const dy = startY - ev.clientY;
    const v = Math.max(0, Math.min(1.2, startVol + dy / 100));
    setTrackVolume(trackId, v);
    fader.querySelector('.fader-handle').style.bottom = (Math.min(1, v) * 100) + '%';
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function startPanDrag(e, trackId, knob) {
  e.preventDefault();
  const startX = e.clientX;
  const startPan = state.tracks.find(t => t.id === trackId).pan;
  let curPan = startPan;
  const onMove = (ev) => {
    const dx = ev.clientX - startX;
    curPan = Math.max(-1, Math.min(1, startPan + dx / 80));
    setTrackPan(trackId, curPan);
    // Rotate knob: -135deg (left) to +135deg (right), 0deg = center
    const angle = curPan * 135;
    knob.style.transform = `rotate(${angle}deg)`;
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function renderVU() {
  state.tracks.forEach(t => {
    const el = document.querySelector(`[data-vu="${t.id}"]`);
    if (!el) return;
    const buf = new Uint8Array(t.analyser.frequencyBinCount);
    t.analyser.getByteTimeDomainData(buf);
    let rms = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      rms += v * v;
    }
    rms = Math.sqrt(rms / buf.length);
    const bars = el.querySelectorAll('.mixer-strip__vu-bar');
    const lit = Math.round(rms * bars.length * 2);
    bars.forEach((b, i) => {
      if (i < lit) {
        b.classList.add(i >= bars.length * 0.75 ? 'mixer-strip__vu-bar--clip' : 'mixer-strip__vu-bar--hot');
      } else {
        b.classList.remove('mixer-strip__vu-bar--hot', 'mixer-strip__vu-bar--clip');
      }
    });
  });
}

// =====================================================================
// RENDER EDITOR
// =====================================================================
function renderEditor() {
  const ed = $('clipEditor');
  const clip = state.selectedClipId ? getClip(state.selectedTrackId, state.selectedClipId) : null;
  if (!clip) {
    ed.innerHTML = '<p class="editor__hint">Selecciona un clip en el timeline para editarlo.</p>';
    return;
  }
  const track = state.tracks.find(t => t.id === clip.trackId);
  ed.innerHTML = `
    <div class="editor__clip-name">▶ ${clip.name} <span style="color: var(--ink-faint); font-size: 11px; font-weight: 400;">(${track.name})</span></div>
    <div class="editor__waveform"><canvas id="editorCanvas" width="1200" height="80"></canvas></div>
    <div class="editor__controls">
      <div class="editor__control">
        <span>Ganancia: <span id="gainVal">${(clip.gain * 100).toFixed(0)}%</span></span>
        <input type="range" id="edGain" min="0" max="2" step="0.01" value="${clip.gain}">
      </div>
      <div class="editor__control">
        <span>Pitch: <span id="pitchVal">${clip.pitch.toFixed(2)}x</span></span>
        <input type="range" id="edPitch" min="0.5" max="2" step="0.01" value="${clip.pitch}">
      </div>
      <div class="editor__control">
        <span>Posición</span>
        <span>${clip.start.toFixed(2)}s</span>
      </div>
      <div class="editor__control">
        <span>Duración</span>
        <span>${clip.duration.toFixed(2)}s</span>
      </div>
      ${clip.type === 'synth' ? `
        <div class="editor__control">
          <span>Waveform</span>
          <select id="edWave">
            <option value="sine" ${clip.waveform === 'sine' ? 'selected' : ''}>Sine</option>
            <option value="square" ${clip.waveform === 'square' ? 'selected' : ''}>Square</option>
            <option value="sawtooth" ${clip.waveform === 'sawtooth' ? 'selected' : ''}>Saw</option>
            <option value="triangle" ${clip.waveform === 'triangle' ? 'selected' : ''}>Triangle</option>
          </select>
        </div>
        <div class="editor__control">
          <span>Frecuencia</span>
          <span>${clip.frequency.toFixed(1)} Hz</span>
        </div>
      ` : ''}
      <div class="editor__control">
        <button id="edDelete" class="btn" style="background: var(--bad); border-color: var(--bad); color: #fff;">🗑 Borrar clip</button>
      </div>
    </div>
  `;
  // Draw waveform
  if (clip.buffer) {
    const canvas = $('editorCanvas');
    const ctx2d = canvas.getContext('2d');
    const data = clip.buffer.getChannelData(0);
    const step = Math.ceil(data.length / canvas.width);
    const mid = canvas.height / 2;
    ctx2d.fillStyle = 'rgba(0, 255, 240, 0.15)';
    ctx2d.fillRect(0, 0, canvas.width, canvas.height);
    ctx2d.strokeStyle = '#00fff0';
    ctx2d.lineWidth = 1;
    ctx2d.beginPath();
    for (let i = 0; i < canvas.width; i++) {
      let min = 1.0, max = -1.0;
      for (let j = 0; j < step; j++) {
        const idx = (i * step) + j;
        if (idx < data.length) {
          const v = data[idx];
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
      ctx2d.moveTo(i, mid + min * mid);
      ctx2d.lineTo(i, mid + max * mid);
    }
    ctx2d.stroke();
  } else {
    const canvas = $('editorCanvas');
    const ctx2d = canvas.getContext('2d');
    ctx2d.fillStyle = 'rgba(255, 46, 99, 0.15)';
    ctx2d.fillRect(0, 0, canvas.width, canvas.height);
    ctx2d.fillStyle = '#ff2e63';
    ctx2d.font = '14px JetBrains Mono';
    ctx2d.fillText('(Sin waveform — clip generado: ' + clip.type + ')', 20, 45);
  }
  // Listeners
  $('edGain').addEventListener('input', (e) => {
    clip.gain = parseFloat(e.target.value);
    $('gainVal').textContent = (clip.gain * 100).toFixed(0) + '%';
  });
  $('edPitch').addEventListener('input', (e) => {
    clip.pitch = parseFloat(e.target.value);
    $('pitchVal').textContent = clip.pitch.toFixed(2) + 'x';
  });
  if ($('edWave')) {
    $('edWave').addEventListener('change', (e) => { clip.waveform = e.target.value; });
  }
  $('edDelete').addEventListener('click', () => {
    if (confirm('¿Borrar clip "' + clip.name + '"?')) {
      removeClip(clip.trackId, clip.id);
    }
  });
}

// =====================================================================
// FILE LOADING
// =====================================================================
async function loadAudioFile(file) {
  const ctx = getCtx();
  const arrayBuffer = await file.arrayBuffer();
  const buffer = await ctx.decodeAudioData(arrayBuffer);
  return buffer;
}

// =====================================================================
// EXPORT WAV
// =====================================================================
async function exportWAV() {
  toast('⏳ Renderizando...');
  const totalDuration = Math.max(state.duration, ...state.tracks.flatMap(t => t.clips.map(c => c.start + c.duration)));
  const sampleRate = 44100;
  const length = Math.ceil(totalDuration * sampleRate);
  const offlineCtx = new OfflineAudioContext(2, length, sampleRate);
  // Master
  const master = offlineCtx.createGain();
  master.gain.value = 0.8;
  master.connect(offlineCtx.destination);

  state.tracks.forEach(t => {
    const trackGain = offlineCtx.createGain();
    trackGain.gain.value = t.mute ? 0 : t.volume;
    const pan = offlineCtx.createStereoPanner();
    pan.pan.value = t.pan;
    trackGain.connect(pan);
    pan.connect(master);

    t.clips.forEach(clip => {
      if (clip.type === 'audio' && clip.buffer) {
        const src = offlineCtx.createBufferSource();
        src.buffer = clip.buffer;
        src.playbackRate.value = clip.pitch || 1.0;
        const g = offlineCtx.createGain();
        g.gain.value = clip.gain;
        src.connect(g);
        g.connect(trackGain);
        src.start(clip.start, clip.startOffset || 0, Math.min(clip.duration, clip.buffer.duration));
      } else if (clip.type === 'synth') {
        const osc = offlineCtx.createOscillator();
        osc.type = clip.waveform;
        osc.frequency.value = clip.frequency;
        const g = offlineCtx.createGain();
        const t0 = clip.start;
        const t1 = clip.start + Math.min(clip.duration, 0.5);
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.4 * clip.gain, t0 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, t1);
        osc.connect(g);
        g.connect(trackGain);
        osc.start(t0);
        osc.stop(t1 + 0.05);
      } else if (clip.type === 'drums' && clip.drumPattern) {
        const bpm = state.bpm;
        const beatDur = 60 / bpm;
        clip.drumPattern.steps.forEach((step, i) => {
          if (step > 0) {
            const t0 = clip.start + i * (beatDur / 4);
            renderOfflineDrum(offlineCtx, step, t0, trackGain, clip.gain);
          }
        });
      }
    });
  });

  const rendered = await offlineCtx.startRendering();
  const wav = audioBufferToWav(rendered);
  const blob = new Blob([wav], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'daw-export-' + Date.now() + '.wav';
  a.click();
  URL.revokeObjectURL(url);
  toast('✅ WAV exportado', 'success');
}

function renderOfflineDrum(ctx, type, time, dest, gain) {
  if (type === 1) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(0.001, time + 0.5);
    g.gain.setValueAtTime(0.8 * gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.5);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + 0.5);
  } else if (type === 2) {
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 1000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5 * gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.2);
    noise.connect(filt);
    filt.connect(g);
    g.connect(dest);
    noise.start(time);
    noise.stop(time + 0.2);
  } else if (type === 3) {
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3 * gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    noise.connect(filt);
    filt.connect(g);
    g.connect(dest);
    noise.start(time);
    noise.stop(time + 0.05);
  }
}

function audioBufferToWav(buffer) {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; // PCM
  const bitDepth = 16;
  const length = buffer.length * numChannels * 2 + 44;
  const ab = new ArrayBuffer(length);
  const view = new DataView(ab);
  let offset = 0;
  const writeString = (s) => { for (let i = 0; i < s.length; i++) view.setUint8(offset++, s.charCodeAt(i)); };
  writeString('RIFF');
  view.setUint32(offset, length - 8, true); offset += 4;
  writeString('WAVE');
  writeString('fmt ');
  view.setUint32(offset, 16, true); offset += 4;
  view.setUint16(offset, format, true); offset += 2;
  view.setUint16(offset, numChannels, true); offset += 2;
  view.setUint32(offset, sampleRate, true); offset += 4;
  view.setUint32(offset, sampleRate * numChannels * 2, true); offset += 4;
  view.setUint16(offset, numChannels * 2, true); offset += 2;
  view.setUint16(offset, bitDepth, true); offset += 2;
  writeString('data');
  view.setUint32(offset, length - offset - 4, true); offset += 4;
  const channels = [];
  for (let i = 0; i < numChannels; i++) channels.push(buffer.getChannelData(i));
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numChannels; c++) {
      let s = Math.max(-1, Math.min(1, channels[c][i]));
      s = s < 0 ? s * 0x8000 : s * 0x7FFF;
      view.setInt16(offset, s, true);
      offset += 2;
    }
  }
  return ab;
}

// =====================================================================
// TABS
// =====================================================================
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('tab--active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('tab-content--active'));
    tab.classList.add('tab--active');
    $('tab-' + tab.dataset.tab).classList.add('tab-content--active');
  });
});

// =====================================================================
// EVENTS
// =====================================================================
$('btnPlay').addEventListener('click', () => state.isPlaying ? pause() : play());
$('btnStop').addEventListener('click', stop);
$('btnRecord').addEventListener('click', toggleRecord);
$('btnLoop').addEventListener('click', toggleLoop);
$('bpm').addEventListener('change', (e) => {
  state.bpm = Math.max(40, Math.min(240, parseInt(e.target.value) || 120));
  e.target.value = state.bpm;
});
$('btnAddTrack').addEventListener('click', () => {
  // Ciclar entre tipos
  const types = ['audio', 'synth', 'drums'];
  const lastType = state.tracks[state.tracks.length - 1]?.type || 'audio';
  const nextType = types[(types.indexOf(lastType) + 1) % types.length];
  addTrack(nextType);
});
$('btnExport').addEventListener('click', exportWAV);

// File input
$('audioFileInput').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files);
  for (const file of files) {
    try {
      const buffer = await loadAudioFile(file);
      const track = state.tracks.find(t => t.id === state.selectedTrackId);
      if (!track) {
        const nt = addTrack('audio', file.name.replace(/\.[^.]+$/, ''));
        addClip(nt.id, {
          name: file.name,
          start: state.currentTime,
          duration: buffer.duration,
          buffer,
          type: 'audio',
        });
      } else {
        addClip(track.id, {
          name: file.name,
          start: state.currentTime,
          duration: buffer.duration,
          buffer,
          type: 'audio',
        });
      }
    } catch(err) {
      toast('Error cargando ' + file.name + ': ' + err.message, 'error');
    }
  }
  e.target.value = '';
  renderTimeline();
  toast('✅ Archivos cargados', 'success');
});

// Drag & drop de audio
['dragover', 'dragenter'].forEach(evt => {
  document.body.addEventListener(evt, (e) => { e.preventDefault(); });
});
document.body.addEventListener('drop', async (e) => {
  e.preventDefault();
  const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('audio/'));
  for (const file of files) {
    try {
      const buffer = await loadAudioFile(file);
      let track = state.tracks.find(t => t.id === state.selectedTrackId);
      if (!track || track.type !== 'audio') {
        track = addTrack('audio', file.name.replace(/\.[^.]+$/, ''));
      }
      addClip(track.id, {
        name: file.name,
        start: state.currentTime,
        duration: buffer.duration,
        buffer,
        type: 'audio',
      });
    } catch(err) {
      toast('Error: ' + err.message, 'error');
    }
  }
  renderTimeline();
  toast(`✅ ${files.length} archivo(s) cargados`, 'success');
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); state.isPlaying ? pause() : play(); }
  if (e.code === 'KeyR') toggleRecord();
  if (e.code === 'KeyL') toggleLoop();
  if (e.code === 'Escape') { pause(); state.currentTime = 0; updateTimeDisplay(); updatePlayhead(); }
});

// =====================================================================
// INIT
// =====================================================================
addTrack('drums', '🥁 Kick');
// Add starter drum pattern
const drumTrack = state.tracks[0];
addClip(drumTrack.id, {
  name: 'Basic Beat',
  start: 0,
  duration: 4,
  drumPattern: { steps: [1, 0, 3, 0, 2, 0, 3, 0, 1, 0, 3, 0, 2, 3, 3, 0] },
  gain: 0.5,
});

addTrack('synth', '🎹 Lead');
addTrack('audio', '🎵 Track Audio');

state.isLooping = true;
$('btnLoop').classList.add('transport__btn--active');

toast('🎚️ DAW lista — agrega audio, sintes o drums', 'success');
