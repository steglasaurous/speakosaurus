import { Component, EventEmitter, inject, Input, OnInit, Output } from '@angular/core';

import { FormsModule } from '@angular/forms';
import {
  DEFAULT_VOICE_TWEAKS,
  ELEVENLABS_MODEL_OPTIONS,
  VoiceTweakSettings,
} from '../../services/voices.service';
import { SettingsService } from '../../services/settings.service';

const ELEVENLABS_MODEL_SETTING = 'elevenLabsModel';
const ELEVENLABS_FALLBACK_MODEL = 'eleven_multilingual_v2';

@Component({
  selector: 'app-voice-tweaks',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './voice-tweaks.component.html',
  styleUrl: './voice-tweaks.component.scss',
})
export class VoiceTweaksComponent implements OnInit {
  private settingsService = inject(SettingsService);

  @Input() providerName: string | null = null;
  @Input() supportedStyles: string[] = [];
  @Input() tweaks: VoiceTweakSettings = { ...DEFAULT_VOICE_TWEAKS };
  @Output() tweaksChange = new EventEmitter<VoiceTweakSettings>();

  readonly elevenLabsModelOptions = ELEVENLABS_MODEL_OPTIONS;
  defaultElevenLabsModel = ELEVENLABS_FALLBACK_MODEL;

  ngOnInit(): void {
    this.settingsService.getSetting(ELEVENLABS_MODEL_SETTING).subscribe({
      next: (setting) => {
        this.defaultElevenLabsModel = setting.value || setting.default || ELEVENLABS_FALLBACK_MODEL;
      },
    });
  }

  get effectiveElevenLabsModel(): string {
    return this.tweaks.elevenLabsModel || this.defaultElevenLabsModel;
  }

  get defaultElevenLabsModelLabel(): string {
    return (
      this.elevenLabsModelOptions.find((model) => model.id === this.defaultElevenLabsModel)?.label ??
      this.defaultElevenLabsModel
    );
  }

  get showSpeed(): boolean {
    return (
      this.providerName != null &&
      this.providerName !== 'ttsMonster' &&
      this.providerName !== 'ttsMonsterUnofficial' &&
      !this.isElevenLabsV4
    );
  }

  get showPitch(): boolean {
    return this.providerName === 'azure';
  }

  get showVolume(): boolean {
    return !!this.providerName;
  }

  get showAzureStyle(): boolean {
    return this.providerName === 'azure' && this.supportedStyles.length > 0;
  }

  get showAzureStyleDegree(): boolean {
    return this.showAzureStyle && !!this.tweaks.azureStyle;
  }

  get showElevenLabs(): boolean {
    return this.providerName === 'elevenlabs';
  }

  get isElevenLabsV4(): boolean {
    return this.showElevenLabs && this.effectiveElevenLabsModel === 'eleven_v4';
  }

  get showPiper(): boolean {
    return this.providerName === 'piper';
  }

  get showMonsterHint(): boolean {
    return this.providerName === 'ttsMonster' || this.providerName === 'ttsMonsterUnofficial';
  }

  get isAtDefaults(): boolean {
    return (
      JSON.stringify({ ...DEFAULT_VOICE_TWEAKS, ...this.tweaks }) ===
      JSON.stringify(DEFAULT_VOICE_TWEAKS)
    );
  }

  reset(): void {
    this.tweaks = { ...DEFAULT_VOICE_TWEAKS };
    this.tweaksChange.emit(this.tweaks);
  }

  patch(partial: Partial<VoiceTweakSettings>): void {
    this.tweaks = { ...this.tweaks, ...partial };
    this.tweaksChange.emit(this.tweaks);
  }

  patchNumber(field: keyof VoiceTweakSettings, value: string | number): void {
    this.patch({ [field]: Number(value) } as Partial<VoiceTweakSettings>);
  }

  formatMultiplier(value: number | undefined, fallback = 1): string {
    return `${(value ?? fallback).toFixed(2)}×`;
  }

  formatPercent(value: number | undefined, fallback = 1): string {
    return `${Math.round((value ?? fallback) * 100)}%`;
  }

  formatFixed(value: number | undefined, fallback = 0): string {
    return (value ?? fallback).toFixed(2);
  }
}
