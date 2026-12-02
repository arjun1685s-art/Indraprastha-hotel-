// Web Audio API siren & alert synthesizer — used exclusively in staff dashboards (Waiter, Kitchen, Admin).
let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function playStaffSiren(style: string = 'classic_siren') {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  if (style === 'kitchen_bell') {
    // Crisp high-volume double brass service bell chime
    [0, 0.25, 0.5].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1174.66, now + offset); // D6
      osc.frequency.exponentialRampToValueAtTime(1567.98, now + offset + 0.08); // G6
      gain.gain.setValueAtTime(0.45, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.23);
    });
    return;
  }

  if (style === 'urgent_chime') {
    // Three-tone ascending alert
    const freqs = [659.25, 880, 1174.66];
    freqs.forEach((f, idx) => {
      const offset = idx * 0.16;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now + offset);
      gain.gain.setValueAtTime(0.32, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.26);
    });
    return;
  }

  // Default: Classic loud dual-sweep restaurant alert siren
  for (let cycle = 0; cycle < 2; cycle++) {
    const start = now + cycle * 0.55;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(620, start);
    osc.frequency.linearRampToValueAtTime(1180, start + 0.25);
    osc.frequency.linearRampToValueAtTime(620, start + 0.5);

    gain.gain.setValueAtTime(0.01, start);
    gain.gain.linearRampToValueAtTime(0.4, start + 0.05);
    gain.gain.setValueAtTime(0.4, start + 0.42);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.52);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.53);
  }
}

export function unlockStaffAudio() {
  getAudioContext();
}
