export interface NoiseGateHoldState {
  quietSince: number | null;
}

export function createNoiseGateHoldState(): NoiseGateHoldState {
  return { quietSince: null };
}

/**
 * Updates hold tracking from the latest mic sample.
 * Level above the threshold clears the quiet timer; otherwise the timer starts
 * on the first quiet sample and is left unchanged while the mic stays quiet.
 */
export function observeNoiseGateLevel(
  state: NoiseGateHoldState,
  level: number,
  threshold: number,
  now: number,
): NoiseGateHoldState {
  if (level > threshold) {
    return { quietSince: null };
  }
  if (state.quietSince === null) {
    return { quietSince: now };
  }
  return state;
}

export function isNoiseGateHoldComplete(
  state: NoiseGateHoldState,
  holdMs: number,
  now: number,
): boolean {
  if (state.quietSince === null) {
    return false;
  }
  return now - state.quietSince >= Math.max(0, holdMs);
}

/**
 * Maps time-domain RMS (0–1) to a 0–100 meter value using a -60 dB floor.
 */
export function rmsToNoiseGateLevel(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) {
    return 0;
  }
  const db = 20 * Math.log10(rms);
  const level = ((db + 60) / 60) * 100;
  return Math.max(0, Math.min(100, level));
}

export function clampNoiseGateThreshold(value: number): number {
  if (!Number.isFinite(value)) {
    return 10;
  }
  return Math.max(0, Math.min(100, value));
}

export function clampNoiseGateHoldMs(value: number): number {
  if (!Number.isFinite(value)) {
    return 1000;
  }
  return Math.max(0, value);
}
