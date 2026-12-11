// Everything heavy happens here, on the device, away from the screen so it stays smooth.
//  - Silero VAD (2 MB): finds where speech starts and stops, even with background noise.
//  - Moonshine base (about 63 MB): turns each phrase into words (English).
//  - WeSpeaker ResNet34 (7 MB): a voiceprint for each phrase, used to tell people apart.
// Models download once and are then kept by the browser. No audio leaves the device.
import { pipeline, AutoProcessor, AutoModel, Tensor, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
const SR = 16000, FRAME = 512, FRAME_MS = 32;
const START_P = 0.5, STAY_P = 0.35, END_SILENCE_MS = 400, SOFT_PHRASE_S = 6, MAX_PHRASE_S = 12, PRE_FRAMES = 8;
let vad = null, asr = null, spkProc = null, spk = null, vadState = null;
const srT = new Tensor("int64", [16000n], []);

const files = {};
function progress(p) {
  if (p.status === "progress" && p.file) {
    files[p.name + "/" + p.file] = { loaded: p.loaded || 0, total: p.total || 0 };
    let loaded = 0, total = 0;
    for (const f of Object.values(files)) { loaded += f.loaded; total += f.total; }
    postMessage({ type: "progress", loaded, total });
  }
}

async function load() {
  [vad, asr, spkProc, spk] = await Promise.all([
    AutoModel.from_pretrained("onnx-community/silero-vad", { config: { model_type: "custom" }, dtype: "fp32", progress_callback: progress }),
    pipeline("automatic-speech-recognition", "onnx-community/moonshine-base-ONNX", { device: "wasm", dtype: "q8", progress_callback: progress }),
    AutoProcessor.from_pretrained("onnx-community/wespeaker-voxceleb-resnet34-LM", { progress_callback: progress }),
    AutoModel.from_pretrained("onnx-community/wespeaker-voxceleb-resnet34-LM", { device: "wasm", dtype: "q8", progress_callback: progress }),
  ]);
  resetVad();
  await asr(new Float32Array(SR), { max_new_tokens: 3 });
  await voice(new Float32Array(SR));
  postMessage({ type: "ready" });
}
let vadCtx = new Float32Array(64);
function resetVad() { vadState = new Tensor("float32", new Float32Array(256), [2, 1, 128]); vadCtx = new Float32Array(64); }

async function speechProb(frame) {
  // Silero v5 expects the last 64 samples of the previous frame in front of each 512-sample frame
  const inp = new Float32Array(64 + FRAME); inp.set(vadCtx); inp.set(frame, 64); vadCtx = frame.slice(FRAME - 64);
  const o = await vad({ input: new Tensor("float32", inp, [1, inp.length]), sr: srT, state: vadState });
  vadState = o.stateN;
  return o.output.data[0];
}

async function words(audio) {
  // a cap on word-pieces per second stops runaway repeats; 7 a second is plenty even for fast talkers
  const out = await asr(audio, { max_new_tokens: Math.ceil(audio.length / SR * 7) + 6 });
  return tidy(out && out.text || "");
}

// The model sometimes gets stuck repeating itself ("M. M. M. M.", or a whole clause again and again).
// A phrase of 3+ words said twice in a row is kept once; a word or two ("yes yes") at most twice.
function tidy(t) {
  t = t.replace(/\s*,(\s*,)+/g, ",").replace(/\s+/g, " ").trim();
  const w = t.split(" "), k = x => x.toLowerCase().replace(/[^a-z0-9']/g, "");
  const same = (i, j, n) => { for (let m = 0; m < n; m++) if (k(w[i + m]) !== k(w[j + m])) return false; return true; };
  for (let n = 12; n >= 1; n--) {
    for (let i = 0; i + 2 * n <= w.length; i++) {
      const keep = n >= 3 ? 1 : 2;
      while (i + (keep + 1) * n <= w.length && (keep === 1 || same(i, i + n, n)) && same(i + (keep - 1) * n, i + keep * n, n)) w.splice(i + keep * n, n);
    }
  }
  return w.join(" ");
}

async function voice(audio) {
  const out = await spk(await spkProc(audio));
  const t = out.last_hidden_state || out[Object.keys(out)[0]];
  const v = Float32Array.from(t.data);
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

// If a phrase holds two voices (people talking straight after each other), cut it where the voice changes.
async function split(audio, depth = 0) {
  const W = Math.round(1.5 * SR), H = W / 2;
  if (audio.length < 3.2 * SR || depth > 2) return [audio];
  const em = [];
  for (let s = 0; s + W <= audio.length; s += H) em.push(await voice(audio.subarray(s, s + W)));
  let worst = 1, at = -1;
  for (let i = 0; i + 2 < em.length; i++) { const s = dot(em[i], em[i + 2]); if (s < worst) { worst = s; at = i; } }
  if (at < 0 || worst > 0.3) return [audio];
  let cut = (at + 2) * H, best = Infinity;
  for (let c = Math.max(SR * 0.8, cut - 0.4 * SR); c <= Math.min(audio.length - SR * 0.8, cut + 0.4 * SR); c += 160) {
    let e = 0; for (let i = c; i < c + 320 && i < audio.length; i++) e += audio[i] * audio[i];
    if (e < best) { best = e; cut = c; }
  }
  cut = Math.round(cut);
  return [...await split(audio.slice(0, cut), depth + 1), ...await split(audio.slice(cut), depth + 1)];
}

let phrase = null, pre = [], silence = 0, lastInterim = 0, pid = 0, pending = new Float32Array(0);
const join = ch => { let n = 0; for (const c of ch) n += c.length; const a = new Float32Array(n); let o = 0; for (const c of ch) { a.set(c, o); o += c.length; } return a; };

async function finish(p, cutMidway) {
  const keep = cutMidway ? p.frames.length : Math.max(0, p.frames.length - Math.max(0, silence - 3));
  const audio = join(p.frames.slice(0, keep));
  if (audio.length < SR * 0.3) { postMessage({ type: "drop", id: p.id }); return; }
  const parts = await split(audio);
  for (const part of parts) {
    const text = await words(part);
    const emb = text && part.length >= SR * 0.8 ? await voice(part) : null;
    postMessage({ type: "final", id: p.id, text, emb, secs: part.length / SR }, emb ? [emb.buffer] : []);
  }
  postMessage({ type: "done", id: p.id });
}

async function onFrame(f) {
  const p = await speechProb(f);
  postMessage({ type: "level", p });
  if (!phrase) {
    pre.push(f); if (pre.length > PRE_FRAMES) pre.shift();
    if (p >= START_P) { phrase = { frames: pre.slice(), probs: pre.map(() => 0), id: ++pid }; pre = []; silence = 0; postMessage({ type: "speech", id: phrase.id }); }
    return;
  }
  phrase.frames.push(f);
  silence = p < STAY_P ? silence + 1 : 0;
  const secs = phrase.frames.length * FRAME / SR;
  phrase.probs.push(p);
  // Fast talkers hardly pause: after 6 s, end at the first little breath (2 quiet frames);
  // at 12 s, cut at the quietest moment of the last 2 s, so words are not chopped in half.
  if (silence * FRAME_MS >= END_SILENCE_MS || (secs >= SOFT_PHRASE_S && silence >= 2)) {
    const p2 = phrase; phrase = null; await finish(p2); silence = 0; return;
  }
  if (secs >= MAX_PHRASE_S) {
    const n = phrase.frames.length, from = n - Math.round(2 * SR / FRAME);
    let at = n, lo = Infinity;
    for (let i = from; i < n; i++) if (phrase.probs[i] < lo) { lo = phrase.probs[i]; at = i + 1; }
    const rest = phrase.frames.slice(at), restP = phrase.probs.slice(at), p2 = phrase;
    p2.frames = p2.frames.slice(0, at);
    phrase = { frames: rest, probs: restP, id: ++pid }; silence = 0;
    postMessage({ type: "speech", id: phrase.id });
    await finish(p2, true); return;
  }
  if (secs > 1.5 && Date.now() - lastInterim > 2000) {
    lastInterim = Date.now();
    postMessage({ type: "interim", id: phrase.id, text: await words(join(phrase.frames)) });
  }
}

let chain = Promise.resolve(), queued = 0, warned = false;
const ready = load().catch(e => { postMessage({ type: "failed", error: String(e && e.message || e) }); throw e; });

onmessage = ({ data }) => {
  if (data.type === "audio") {
    // if this device can't keep up, skip audio rather than fall further and further behind
    if (queued > SR * 20 && asr) { if (!warned) { warned = true; postMessage({ type: "behind" }); } return; }
    queued += data.audio.length;
    chain = chain.then(async () => {
      queued -= data.audio.length;
      try { await ready; } catch (e) { return; }
      const all = new Float32Array(pending.length + data.audio.length); all.set(pending); all.set(data.audio, pending.length);
      let o = 0;
      try { for (; o + FRAME <= all.length; o += FRAME) await onFrame(all.slice(o, o + FRAME)); }
      catch (e) { postMessage({ type: "error", error: String(e && e.message || e) }); }
      pending = all.slice(o);
    });
  } else if (data.type === "reset") {
    chain = chain.then(async () => {
      if (phrase && data.flush) { const p2 = phrase; phrase = null; try { await finish(p2); } catch (e) {} }
      phrase = null; pre = []; silence = 0; pending = new Float32Array(0); if (vad) resetVad();
    });
  }
};
