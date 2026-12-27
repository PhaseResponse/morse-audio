// morse.js - hide a Morse message in one drum of a funk groove, saved as MIDI.
// Bar 1: count-in (1 2 3 4). Bar 2: groove. Bar 3: groove + code drum pickup on beat 4. Bar 4 on: the message.
// Code drum, one symbol per 8th note: a dot hits at the start of the 8th note, a dash hits halfway through it.

const MORSE = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..", J: ".---",
  K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-",
  U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..", 0: "-----", 1: ".----", 2: "..---",
  3: "...--", 4: "....-", 5: ".....", 6: "-....", 7: "--...", 8: "---..", 9: "----.", ".": ".-.-.-",
  ",": "--..--", "?": "..--..", "'": ".----.", "!": "-.-.--", "/": "-..-.", "-": "-....-", "@": ".--.-.",
};

const TICKS_PER_BEAT = 960;                 // MIDI time resolution
const SLOTS_PER_BAR = 8;                    // 8th notes in a 4/4 bar (one Morse symbol each)
const STEPS_PER_BAR = 16;                   // 16th notes in a 4/4 bar (groove pattern positions)
const WORD_GAP = 3;                         // rests (8th notes) between words; 1 rest between letters
const COUNT_IN = [0, 4, 8, 12];             // bar 1: count-in drum on the 4 beats
const PICKUP = [12, 13, 14, 15];            // bar 3: code drum on 4 e & a
const INTRO_BARS = 3;                       // the message starts in bar 4

const GROOVE = {                            // drum -> 16th positions; [position, velocity] = softer
  kick: [0, 6, 10],
  snare: [4, [7, 45], [9, 45], 12, [15, 45]],
};
const FILL = { mid_tom: [12], low_tom: [14] };   // added every FILL_EVERY bars
const FILL_EVERY = 4;
const COUNT_IN_DRUM = "snare";
const TAIL_BARS = 1;

function messageToSlots(text) {
  // text -> one symbol per 8th note: '.' dot, '-' dash, ' ' rest
  const slots = [], skipped = [];
  const words = text.toUpperCase().split(/\s+/).filter(Boolean);
  words.forEach((word, w) => {
    const letters = [];
    for (const ch of word) (MORSE[ch] ? letters.push(MORSE[ch]) : skipped.push(ch));
    letters.forEach((code, i) => {
      slots.push(...code);
      if (i < letters.length - 1) slots.push(" ");
    });
    if (w < words.length - 1) slots.push(..." ".repeat(WORD_GAP));
  });
  return { slots, skipped };
}

function buildEvents(text, notes, code) {
  // note events [tick, midi_note, velocity, length_ticks, drum] for the whole clip
  const t8 = TICKS_PER_BEAT / 2, t16 = TICKS_PER_BEAT / 4;
  const { slots: symbols, skipped } = messageToSlots(text);
  let slots = Array(INTRO_BARS * SLOTS_PER_BAR).fill(" ").concat(symbols);
  slots = slots.concat(Array((SLOTS_PER_BAR - (slots.length % SLOTS_PER_BAR)) % SLOTS_PER_BAR).fill(" "));
  slots = slots.concat(Array(TAIL_BARS * SLOTS_PER_BAR).fill(" "));
  const nBars = slots.length / SLOTS_PER_BAR;

  const events = COUNT_IN.map((pos) => [pos * t16, notes[COUNT_IN_DRUM], 100, t16, COUNT_IN_DRUM]);   // bar 1
  PICKUP.forEach((pos) => events.push([(2 * STEPS_PER_BAR + pos) * t16, notes[code], 100, t16, code])); // bar 3
  slots.forEach((sym, s) => {                                     // the code drum: dot on the 8th, dash a 16th later
    if (sym !== " ") events.push([s * t8 + (sym === "-" ? t16 : 0), notes[code], 100, t16, code]);
  });
  for (let bar = 1; bar < nBars; bar++) {                         // the rest of the groove, from bar 2
    const b0 = bar * STEPS_PER_BAR * t16;
    const parts = { ...GROOVE };
    if (bar >= INTRO_BARS && bar % FILL_EVERY === FILL_EVERY - 1) Object.assign(parts, FILL);
    for (const [drum, hits] of Object.entries(parts)) {
      if (drum === code) continue;                                // the code drum plays only the message
      for (const h of hits) {
        const [pos, vel] = Array.isArray(h) ? h : [h, 100];
        events.push([b0 + pos * t16, notes[drum], vel, t16, drum]);
      }
    }
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  return { events, symbols, skipped, nBars };
}

function vlq(n) {
  const out = [n & 0x7f];
  n >>= 7;
  while (n) { out.push((n & 0x7f) | 0x80); n >>= 7; }
  return out.reverse();
}

function midiBytes(events, bpm) {
  // standard MIDI file (format 0, drums on channel 10)
  const msgs = [];
  for (const [tick, note, vel, length] of events) {
    msgs.push([tick, 1, [0x99, note, vel]]);                      // note on
    msgs.push([tick + length, 0, [0x89, note, 0]]);              // note off
  }
  msgs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const tempo = Math.round(60000000 / bpm);
  const track = [...vlq(0), 0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255,
                 ...vlq(0), 0xff, 0x58, 0x04, 4, 2, 24, 8];
  let now = 0;
  for (const [tick, , data] of msgs) { track.push(...vlq(tick - now), ...data); now = tick; }
  track.push(...vlq(0), 0xff, 0x2f, 0x00);
  const n = track.length;
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, TICKS_PER_BEAT >> 8, TICKS_PER_BEAT & 255];
  return new Uint8Array([...header, 0x4d, 0x54, 0x72, 0x6b, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...track]);
}

function makeMorseMidi(text, notes, code, bpm) {
  // text -> MIDI bytes, plus the note events, the dots and dashes and any skipped characters
  const { events, symbols, skipped, nBars } = buildEvents(text, notes, code);
  return { bytes: midiBytes(events, bpm), events, symbols, skipped, nBars };
}

// ---- simple synthesized drums, to listen in the browser (each drum by its role, not its note number) ----

const DRUM_SOUND = {                        // start Hz, end Hz, pitch drop time s, decay s, noise amount
  kick:    [120, 45, 0.10, 0.30, 0.0],
  snare:   [190, 170, 0.05, 0.12, 0.8],
  code:    [420, 380, 0.02, 0.06, 0.55],   // the code drum: a high snare
  mid_tom: [190, 150, 0.12, 0.25, 0.05],
  low_tom: [140, 110, 0.12, 0.28, 0.05],
};

function drumHit(drum, sr) {
  // one hit: a sine that drops in pitch, plus noise, both fading out
  const [f0, f1, drop, decay, noise] = DRUM_SOUND[drum];
  const n = Math.round(sr * decay * 5);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = f1 + (f0 - f1) * Math.exp(-t / drop);
    phase += 2 * Math.PI * f / sr;
    const env = Math.exp(-t / decay);
    out[i] = env * ((1 - noise) * Math.sin(phase) + noise * (Math.random() * 2 - 1) * Math.exp(-t / (decay * 0.6)));
  }
  return out;
}

function renderAudio(events, nBars, bpm, sr) {
  // the whole groove as samples (mono)
  const secPerTick = 60 / bpm / TICKS_PER_BEAT;
  const out = new Float32Array(Math.ceil((nBars * 240 / bpm + 1) * sr));
  const hits = {};
  for (const [tick, , vel, , drum] of events) {
    if (!DRUM_SOUND[drum]) continue;
    hits[drum] = hits[drum] || drumHit(drum, sr);
    const start = Math.round(tick * secPerTick * sr), h = hits[drum], g = vel / 127;
    for (let i = 0; i < h.length && start + i < out.length; i++) out[start + i] += g * h[i];
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i] *= 0.9 / (peak || 1);
  return out;
}

if (typeof module !== "undefined") module.exports = { makeMorseMidi, renderAudio, MORSE };
