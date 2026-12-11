// Test harness: pretends to be the microphone in a room of 4 people, using real LibriSpeech recordings.
// Load it in the app page, then tap Start. Afterwards call roomScore() for the result.
// Options: roomTest({room:true, gaps:[...], lens:[...], offset:5})
window.roomTest = async function (o = {}) {
  const offs = [0, 150, 300, 450], clips = [], off = o.offset || 0;
  for (const base of offs) {
    const j = await (await fetch(`https://datasets-server.huggingface.co/rows?dataset=openslr/librispeech_asr&config=clean&split=test&offset=${base + off}&length=5`)).json();
    for (const r of j.rows) clips.push({ spk: r.row.speaker_id, text: r.row.text, buf: await (await fetch(r.row.audio[0].src)).arrayBuffer() });
  }
  window.__truth = [];
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext(); await ac.resume();
    const dest = ac.createMediaStreamDestination(); let out = dest;
    if (o.room) {
      const ir = ac.createBuffer(1, ac.sampleRate * 0.6, ac.sampleRate), d = ir.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ac.sampleRate * 0.12)) * 0.5; d[0] = 1;
      const conv = ac.createConvolver(); conv.normalize = true; conv.buffer = ir; const g = ac.createGain(); g.gain.value = 0.5; g.connect(conv); conv.connect(dest); out = g;
      const nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * (o.noise || 0.006);
      const ns = ac.createBufferSource(); ns.buffer = nb; ns.loop = true; ns.connect(dest); ns.start();
    }
    let t = ac.currentTime + 1; const gaps = o.gaps || [1.3], lens = o.lens || [6], vols = o.room ? [1, 0.6, 0.8, 0.45] : [1, 1, 1, 1]; let n = 0;
    for (let k = 0; k < 5; k++) for (let s = 0; s < 4; s++) {
      const c = clips[s * 5 + k], b = await ac.decodeAudioData(c.buf.slice(0)), src = ac.createBufferSource(); src.buffer = b;
      const vg = ac.createGain(); vg.gain.value = vols[s]; src.connect(vg); vg.connect(out);
      const dur = Math.min(b.duration, lens[k % lens.length]); src.start(t, 0, dur);
      window.__truth.push({ spk: c.spk, text: c.text }); t += dur + gaps[n++ % gaps.length];
    }
    window.__endAt = Date.now() + (t - ac.currentTime + 3) * 1000;
    return dest.stream;
  };
  return clips.length;
};
// Score: each recording's first words are looked up in the transcript to see who it was given to.
window.roomScore = function () {
  const E = JSON.parse(localStorage.getItem("cap.entries") || "[]"), sp = JSON.parse(localStorage.getItem("cap.speakers") || "{}");
  const norm = s => s.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  const words = E.map(e => ({ who: e.spk, w: norm(e.text).split(" ") }));
  const votes = {}, rows = [];
  for (const t of window.__truth) {
    const tw = norm(t.text).split(" ").slice(0, 6); let found = null;
    for (const e of words) { let hit = 0; for (const w of tw) if (w.length > 3 && e.w.includes(w)) hit++; if (hit >= 2) { found = e.who; break; } }
    rows.push([t.spk, found]); if (found) { votes[t.spk] = votes[t.spk] || {}; votes[t.spk][found] = (votes[t.spk][found] || 0) + 1; }
  }
  const used = new Set(); let right = 0;
  for (const s of Object.keys(votes)) { const best = Object.entries(votes[s]).sort((a, b) => b[1] - a[1]); for (const [who, n] of best) if (!used.has(who)) { used.add(who); right += n; break; } }
  return { right, of: window.__truth.length, heard: rows.filter(r => r[1]).length, people: new Set(E.map(e => e.spk)).size,
    lines: E.map(e => (sp[e.spk] ? sp[e.spk].name : e.spk) + ": " + e.text.slice(0, 80)), left: Math.round((window.__endAt - Date.now()) / 1000) };
};
