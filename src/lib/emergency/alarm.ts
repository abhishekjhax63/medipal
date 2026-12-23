/**
 * A synthesised attention tone for the SOS countdown.
 *
 * There is no audio file to download and nothing external is contacted: the tone
 * is generated with the Web Audio API. Browsers may refuse to start audio without
 * a prior user gesture — that is handled by simply not playing, never by
 * pretending the alarm sounded.
 */

type Alarm = { stop: () => void };

export function startAlarm(): Alarm | null {
  if (typeof window === "undefined") return null;
  const AudioContextCtor =
    (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) return null;

  let context: AudioContext;
  try {
    context = new AudioContextCtor();
  } catch {
    return null;
  }

  let stopped = false;
  const gain = context.createGain();
  gain.gain.value = 0.0001;
  gain.connect(context.destination);

  const beep = (at: number, frequency: number) => {
    const osc = context.createOscillator();
    const env = context.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(frequency, at);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(0.35, at + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.34);
    osc.connect(env);
    env.connect(gain);
    osc.start(at);
    osc.stop(at + 0.36);
  };

  const loop = () => {
    if (stopped) return;
    const now = context.currentTime;
    // A two-tone siren, repeated once per second.
    beep(now, 880);
    beep(now + 0.42, 660);
    window.setTimeout(loop, 1000);
  };

  void context.resume?.().then(() => {
    if (!stopped) loop();
  }).catch(() => {
    /* Autoplay blocked — stay silent rather than lie about an alarm. */
  });

  return {
    stop: () => {
      stopped = true;
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.2);
      window.setTimeout(() => void context.close().catch(() => undefined), 260);
    },
  };
}

/** Buzzes the device in a repeating pattern where the Vibration API exists. */
export function startVibration(): () => void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return () => undefined;
  const pattern = [420, 220, 420, 220];
  navigator.vibrate(pattern);
  const timer = window.setInterval(() => navigator.vibrate(pattern), 1400);
  return () => {
    window.clearInterval(timer);
    try {
      navigator.vibrate(0);
    } catch {
      /* ignore */
    }
  };
}
