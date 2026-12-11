// Runs the two on-device models, away from the page so the screen stays smooth.
// Words: Moonshine (speech to text). Voices: WavLM x-vector (a "voiceprint" for each phrase).
// Models download once from Hugging Face and are then kept by the browser. No audio leaves the device.
import { pipeline, AutoProcessor, AutoModelForXVector, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
const ASR_ID = "onnx-community/moonshine-base-ONNX";
const SV_ID = "Xenova/wavlm-base-plus-sv";
let asr = null, svProc = null, sv = null, device = "wasm";
let queue = Promise.resolve();

const files = {};
function progress(p) {
  if (p.status === "progress" && p.file) {
    files[p.name + "/" + p.file] = { loaded: p.loaded || 0, total: p.total || 0 };
    let loaded = 0, total = 0;
    for (const f of Object.values(files)) { loaded += f.loaded; total += f.total; }
    postMessage({ type: "progress", loaded, total });
  }
}

async function makeAsr(dev) {
  return pipeline("automatic-speech-recognition", ASR_ID, {
    device: dev,
    dtype: dev === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
    progress_callback: progress,
  });
}

async function load() {
  let gpu = false;
  try { gpu = !!(self.navigator && navigator.gpu && (await navigator.gpu.requestAdapter())); } catch (e) {}
  try {
    if (gpu) { asr = await makeAsr("webgpu"); device = "webgpu"; }
    else asr = await makeAsr("wasm");
  } catch (e) {
    if (!gpu) throw e;
    asr = await makeAsr("wasm"); device = "wasm";
  }
  await asr(new Float32Array(16000), { max_new_tokens: 3 });
  postMessage({ type: "asr-ready", device });
  try {
    svProc = await AutoProcessor.from_pretrained(SV_ID, { progress_callback: progress });
    sv = await AutoModelForXVector.from_pretrained(SV_ID, { dtype: "q8", device: "wasm", progress_callback: progress });
    await embed(new Float32Array(16000));
    postMessage({ type: "sv-ready" });
  } catch (e) {
    sv = null;
    postMessage({ type: "sv-failed", error: String(e && e.message || e) });
  }
}

async function words(audio) {
  const secs = audio.length / 16000;
  const out = await asr(audio, { max_new_tokens: Math.max(8, Math.ceil(secs * 7)) });
  return (out && out.text || "").trim();
}

async function embed(audio) {
  const inputs = await svProc(audio);
  const { embeddings } = await sv(inputs);
  const v = Float32Array.from(embeddings.data);
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

const ready = load().catch(e => postMessage({ type: "failed", error: String(e && e.message || e) }));

onmessage = ({ data }) => {
  queue = queue.then(async () => {
    await ready;
    if (!asr) return;
    try {
      if (data.type === "interim") {
        postMessage({ type: "interim", id: data.id, text: await words(data.audio) });
      } else if (data.type === "final") {
        const text = await words(data.audio);
        let emb = null;
        if (sv && data.audio.length >= 16000 * 0.8) { try { emb = await embed(data.audio); } catch (e) {} }
        postMessage({ type: "final", id: data.id, text, emb }, emb ? [emb.buffer] : []);
      } else if (data.type === "embed") {
        postMessage({ type: "emb", id: data.id, emb: sv ? await embed(data.audio) : null });
      }
    } catch (e) {
      postMessage({ type: "error", id: data.id, error: String(e && e.message || e) });
    }
  });
};
