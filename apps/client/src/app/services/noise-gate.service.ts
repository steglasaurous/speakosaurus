import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SettingsService } from './settings.service';
import {
  clampNoiseGateHoldMs,
  clampNoiseGateThreshold,
  createNoiseGateHoldState,
  isNoiseGateHoldComplete,
  observeNoiseGateLevel,
  rmsToNoiseGateLevel,
  type NoiseGateHoldState,
} from './noise-gate-hold';

export interface NoiseGatePreviewSettings {
  enabled: boolean;
  threshold: number;
  holdMs: number;
  deviceId: string;
}

interface SavedNoiseGateSettings {
  enabled: boolean;
  threshold: number;
  holdMs: number;
  deviceId: string;
}

const METER_INTERVAL_MS = 50;
const WAIT_POLL_MS = 50;

@Injectable({
  providedIn: 'root',
})
export class NoiseGateService implements OnDestroy {
  readonly enabled = signal(false);
  readonly level = signal(0);
  readonly threshold = signal(10);
  readonly holdMs = signal(1000);
  readonly deviceId = signal('');
  readonly blocking = signal(false);
  readonly error = signal<string | null>(null);
  readonly devices = signal<MediaDeviceInfo[]>([]);
  readonly monitoring = signal(false);

  private readonly settingsService = inject(SettingsService);
  private readonly ngZone = inject(NgZone);

  private saved: SavedNoiseGateSettings = {
    enabled: false,
    threshold: 10,
    holdMs: 1000,
    deviceId: '',
  };
  private preview: NoiseGatePreviewSettings | null = null;
  private holdState: NoiseGateHoldState = createNoiseGateHoldState();
  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private meterTimer: ReturnType<typeof setInterval> | null = null;
  private captureGeneration = 0;
  private waitGeneration = 0;
  private started = false;

  constructor() {
    void this.initialize();
  }

  ngOnDestroy(): void {
    this.waitGeneration++;
    this.stopCapture();
  }

  /**
   * Reloads persisted settings and applies them to capture and playback gating.
   */
  async refreshSettings(): Promise<void> {
    try {
      const settings = await firstValueFrom(this.settingsService.getAllSettings());
      const byName = new Map(settings.map((setting) => [setting.name, setting]));
      this.saved = {
        enabled: (byName.get('noiseGateEnabled')?.value ?? byName.get('noiseGateEnabled')?.default) === 'true',
        threshold: clampNoiseGateThreshold(
          parseFloat(byName.get('noiseGateThreshold')?.value ?? byName.get('noiseGateThreshold')?.default ?? '10'),
        ),
        holdMs: clampNoiseGateHoldMs(
          parseFloat(byName.get('noiseGateHoldMs')?.value ?? byName.get('noiseGateHoldMs')?.default ?? '1000'),
        ),
        deviceId: byName.get('noiseGateInputDeviceId')?.value ?? byName.get('noiseGateInputDeviceId')?.default ?? '',
      };
    } catch (error) {
      console.error('Failed to load noise gate settings:', error);
    }
    this.preview = null;
    await this.applyActiveSettings();
  }

  /**
   * Temporarily applies unsaved settings so the settings meter can run while editing.
   * Playback gating still uses the last saved enabled flag.
   */
  async previewSettings(preview: NoiseGatePreviewSettings): Promise<void> {
    this.preview = {
      enabled: preview.enabled,
      threshold: clampNoiseGateThreshold(preview.threshold),
      holdMs: clampNoiseGateHoldMs(preview.holdMs),
      deviceId: preview.deviceId ?? '',
    };
    await this.applyActiveSettings();
  }

  async clearPreview(): Promise<void> {
    this.preview = null;
    await this.applyActiveSettings();
  }

  async refreshDevices(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      this.devices.set([]);
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.devices.set(devices.filter((device) => device.kind === 'audioinput'));
    } catch (error) {
      console.error('Failed to list microphones:', error);
      this.devices.set([]);
    }
  }

  /**
   * Resolves once the mic has stayed at or below the threshold for the hold time.
   * Returns false if the wait was aborted. If the gate is off or capture failed,
   * resolves true immediately so playback can continue.
   */
  async waitUntilQuiet(shouldAbort: () => boolean): Promise<boolean> {
    if (!this.saved.enabled || this.error()) {
      return true;
    }

    const waitId = ++this.waitGeneration;
    this.blocking.set(true);
    try {
      while (waitId === this.waitGeneration) {
        if (shouldAbort()) {
          return false;
        }
        if (!this.saved.enabled || this.error()) {
          return true;
        }
        if (isNoiseGateHoldComplete(this.holdState, this.saved.holdMs, Date.now())) {
          return true;
        }
        await this.sleep(WAIT_POLL_MS);
      }
      return false;
    } finally {
      if (waitId === this.waitGeneration) {
        this.blocking.set(false);
      }
    }
  }

  cancelWait(): void {
    this.waitGeneration++;
    this.blocking.set(false);
  }

  private async initialize(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;
    await this.refreshSettings();
    await this.refreshDevices();
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        void this.refreshDevices();
      });
    }
  }

  private async applyActiveSettings(): Promise<void> {
    const active = this.preview ?? this.saved;
    this.enabled.set(this.saved.enabled);
    this.threshold.set(active.threshold);
    this.holdMs.set(active.holdMs);
    this.deviceId.set(active.deviceId);

    const shouldMonitor = this.saved.enabled || !!this.preview?.enabled;
    if (!shouldMonitor) {
      this.error.set(null);
      this.level.set(0);
      this.holdState = createNoiseGateHoldState();
      this.stopCapture();
      return;
    }

    await this.startCapture(active.deviceId);
  }

  private async startCapture(deviceId: string): Promise<void> {
    const generation = ++this.captureGeneration;
    this.stopCapture(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      this.error.set('Microphone capture is not available');
      this.monitoring.set(false);
      return;
    }

    try {
      const audio: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (deviceId) {
        audio.deviceId = { exact: deviceId };
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      if (generation !== this.captureGeneration) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioContextClass();
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      this.mediaStream = stream;
      this.audioContext = audioContext;
      this.source = source;
      this.analyser = analyser;
      this.error.set(null);
      this.monitoring.set(true);
      this.holdState = createNoiseGateHoldState();
      this.startMeter();
      await this.refreshDevices();
    } catch (error) {
      if (generation !== this.captureGeneration) {
        return;
      }
      console.error('Failed to start noise gate microphone capture:', error);
      this.error.set(this.describeCaptureError(error));
      this.monitoring.set(false);
      this.level.set(0);
      this.stopCapture(false);
    }
  }

  private startMeter(): void {
    this.stopMeter();
    const samples = this.analyser ? new Uint8Array(this.analyser.fftSize) : null;
    this.ngZone.runOutsideAngular(() => {
      this.meterTimer = setInterval(() => {
        if (!this.analyser || !samples) {
          return;
        }
        this.analyser.getByteTimeDomainData(samples);
        let sumSquares = 0;
        for (let i = 0; i < samples.length; i++) {
          const centered = (samples[i] - 128) / 128;
          sumSquares += centered * centered;
        }
        const rms = Math.sqrt(sumSquares / samples.length);
        const nextLevel = rmsToNoiseGateLevel(rms);
        this.holdState = observeNoiseGateLevel(
          this.holdState,
          nextLevel,
          this.saved.threshold,
          Date.now(),
        );
        this.ngZone.run(() => {
          this.level.set(nextLevel);
        });
      }, METER_INTERVAL_MS);
    });
  }

  private stopMeter(): void {
    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
  }

  private stopCapture(incrementGeneration = true): void {
    if (incrementGeneration) {
      this.captureGeneration++;
    }
    this.stopMeter();
    this.source?.disconnect();
    this.source = null;
    this.analyser = null;
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }
    if (this.audioContext && this.audioContext.state !== 'closed') {
      void this.audioContext.close().catch(() => undefined);
    }
    this.audioContext = null;
    this.monitoring.set(false);
  }

  private describeCaptureError(error: unknown): string {
    if (error instanceof DOMException) {
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        return 'Microphone permission denied';
      }
      if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') {
        return 'Selected microphone was not found';
      }
    }
    return 'Could not open the microphone';
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
