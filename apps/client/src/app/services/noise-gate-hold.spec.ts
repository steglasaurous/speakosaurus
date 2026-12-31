import {
  createNoiseGateHoldState,
  isNoiseGateHoldComplete,
  observeNoiseGateLevel,
  rmsToNoiseGateLevel,
} from './noise-gate-hold';

describe('noise gate hold logic', () => {
  it('keeps waiting while the mic is above the threshold', () => {
    let state = createNoiseGateHoldState();
    state = observeNoiseGateLevel(state, 40, 10, 1000);
    expect(state.quietSince).toBeNull();
    expect(isNoiseGateHoldComplete(state, 1000, 2500)).toBe(false);
  });

  it('does not release before the quiet hold time has elapsed', () => {
    let state = createNoiseGateHoldState();
    state = observeNoiseGateLevel(state, 4, 10, 1000);
    expect(isNoiseGateHoldComplete(state, 1000, 1500)).toBe(false);
  });

  it('releases after the mic stays quiet for the full hold time', () => {
    let state = createNoiseGateHoldState();
    state = observeNoiseGateLevel(state, 4, 10, 1000);
    state = observeNoiseGateLevel(state, 3, 10, 1600);
    expect(isNoiseGateHoldComplete(state, 1000, 2000)).toBe(true);
  });

  it('resets the hold timer when the mic goes loud again', () => {
    let state = createNoiseGateHoldState();
    state = observeNoiseGateLevel(state, 4, 10, 1000);
    state = observeNoiseGateLevel(state, 25, 10, 1500);
    expect(state.quietSince).toBeNull();
    expect(isNoiseGateHoldComplete(state, 1000, 2500)).toBe(false);

    state = observeNoiseGateLevel(state, 2, 10, 2600);
    expect(isNoiseGateHoldComplete(state, 1000, 3000)).toBe(false);
    expect(isNoiseGateHoldComplete(state, 1000, 3600)).toBe(true);
  });

  it('maps silence to a low meter level and louder RMS to a higher level', () => {
    expect(rmsToNoiseGateLevel(0)).toBe(0);
    expect(rmsToNoiseGateLevel(0.001)).toBe(0);
    expect(rmsToNoiseGateLevel(0.1)).toBeGreaterThan(rmsToNoiseGateLevel(0.01));
    expect(rmsToNoiseGateLevel(1)).toBe(100);
  });
});
