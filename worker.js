// Runs the two small on-device models, away from the screen so it stays smooth.
// Words: Moonshine base (speech to text, English). Voices: WeSpeaker ResNet34 (a "voiceprint" per phrase, 7 MB).
// Both download once (about 70 MB together) and are then kept by the browser. No audio leaves the device.
import { pipeline, AutoProcessor, AutoModel, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
const ASR_ID = "onnx-community/moonshine-base-ONNX";
const SPK_ID = "onnx-community/wespeaker-voxceleb-resnet34-LM";
let asr = null, spkProc = null, spk = null;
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

async function load() {
  [asr, spkProc, spk] = await Promise.all([
    pipeline("automatic-speech-recognition", ASR_ID, { device: "wasm", dtype: "q8", progress_callback: progress }),
    AutoProcessor.from_pretrained(SPK_ID, { progress_callback: progress }),
    AutoModel.from_pretrained(SPK_ID, { device: "wasm", dtype: "q8", progress_callback: progress }),
  ]);
  await asr(new Float32Array(16000), { max_new_tokens: 3 });
  await voice(new Float32Array(16000));
  postMessage({ type: "ready" });
}

async function words(audio) {
  const secs = audio.length / 16000;
  const out = await asr(audio, { max_new_tokens: Math.ceil(secs * 7) + 8 });
  return (out && out.text || "").trim();
}

async function voice(audio) {
  const out = await spk(await spkProc(audio));
  const t = out.last_hidden_state || out[Object.keys(out)[0]];
  const v = Float32Array.from(t.data);
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

const ready = load().catch(e => { postMessage({ type: "failed", error: String(e && e.message || e) }); throw e; });

onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try { await ready; } catch (e) { return; }
    try {
      if (data.type === "interim") {
        postMessage({ type: "interim", id: data.id, text: await words(data.audio) });
      } else if (data.type === "final") {
        const text = await words(data.audio);
        const emb = text ? await voice(data.audio) : null;
        postMessage({ type: "final", id: data.id, text, emb, secs: data.audio.length / 16000 });
      }
    } catch (e) {
      postMessage({ type: "error", id: data.id, error: String(e && e.message || e) });
    }
  });
};
