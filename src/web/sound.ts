// 効果音。PAIFUL(ramu の src/lib/sound.ts)と同じ合成音(音のファイルは無い)。
import type { MjaiEvent } from '../core/types';

let ctx: AudioContext | null = null;

function getContext(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  // 画面を開いてから操作するまでは止まっている。操作の後なら動かせる
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** ホワイトノイズバッファを生成 */
function createNoiseBuffer(duration: number): AudioBuffer {
  const ac = getContext();
  const sampleRate = ac.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const buffer = ac.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

/** ノイズを鳴らす共通ヘルパー */
function playNoise(opts: {
  duration: number;
  volume: number;
  attack?: number;
  decay: number;
  filterType: BiquadFilterType;
  filterFreq: number;
  filterQ: number;
}): void {
  const ac = getContext();
  const now = ac.currentTime;

  const noise = ac.createBufferSource();
  noise.buffer = createNoiseBuffer(opts.duration);

  const gain = ac.createGain();
  if (opts.attack) {
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(opts.volume, now + opts.attack);
  } else {
    gain.gain.setValueAtTime(opts.volume, now);
  }
  gain.gain.exponentialRampToValueAtTime(0.001, now + opts.decay);

  const filter = ac.createBiquadFilter();
  filter.type = opts.filterType;
  filter.frequency.value = opts.filterFreq;
  filter.Q.value = opts.filterQ;

  noise.connect(filter).connect(gain).connect(ac.destination);
  noise.start(now);
  noise.stop(now + opts.duration);
}

/** 配牌・ツモ: チャッと軽い音 */
export function playZimo(): void {
  playNoise({
    duration: 0.03,
    volume: 0.5,
    attack: 0.003,
    decay: 0.02,
    filterType: 'bandpass',
    filterFreq: 3500,
    filterQ: 0.6,
  });
}

/** 打牌: コンと牌を置く音 */
export function playDapai(): void {
  playNoise({
    duration: 0.05,
    volume: 0.5,
    decay: 0.035,
    filterType: 'lowpass',
    filterFreq: 2000,
    filterQ: 3,
  });
}

/** 鳴き (ポン/チー/カン): 打牌より強めのコン */
export function playNaki(): void {
  playNoise({
    duration: 0.06,
    volume: 0.6,
    decay: 0.045,
    filterType: 'lowpass',
    filterFreq: 1800,
    filterQ: 4,
  });
}

/** リーチ: パチンと横に倒す（高めで鋭い） */
export function playRiichi(): void {
  playNoise({
    duration: 0.04,
    volume: 0.55,
    decay: 0.03,
    filterType: 'bandpass',
    filterFreq: 2500,
    filterQ: 2,
  });
}

/** 和了: チャイム風 */
export function playHule(): void {
  const ac = getContext();
  const now = ac.currentTime;
  const notes = [523, 659, 784];

  for (let i = 0; i < notes.length; i++) {
    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = notes[i];

    const gain = ac.createGain();
    const t = now + i * 0.1;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.2, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);

    osc.connect(gain).connect(ac.destination);
    osc.start(t);
    osc.stop(t + 0.5);
  }
}

/** 流局: 低いブザー */
export function playPingju(): void {
  const ac = getContext();
  const now = ac.currentTime;

  const osc = ac.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = 150;

  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.15, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 400;

  osc.connect(lp).connect(gain).connect(ac.destination);
  osc.start(now);
  osc.stop(now + 0.6);
}

/** 手順 1 つぶんの音 */
export function playEvent(e: MjaiEvent): void {
  try {
    switch (e.type) {
      case 'tsumo': return playZimo();
      case 'dahai': return playDapai();
      case 'chi': case 'pon': case 'daiminkan': case 'ankan': case 'kakan': return playNaki();
      case 'reach': return playRiichi();
    }
  } catch { /* 音が出せない環境では黙る */ }
}

/** 局の結果の音(和了 / 流局) */
export function playEnd(hora: boolean): void {
  try { if (hora) playHule(); else playPingju(); } catch { /* 同上 */ }
}
