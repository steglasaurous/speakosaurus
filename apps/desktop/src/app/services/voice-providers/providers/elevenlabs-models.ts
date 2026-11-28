export type ElevenLabsEndpoint = 'textToSpeech' | 'textToDialogue';

export interface ElevenLabsModel {
  id: string;
  label: string;
  endpoint: ElevenLabsEndpoint;
}

export const DEFAULT_ELEVENLABS_MODEL: ElevenLabsModel = {
  id: 'eleven_multilingual_v2',
  label: 'Multilingual v2 (lifelike, 29 languages)',
  endpoint: 'textToSpeech',
};

export const DEFAULT_ELEVENLABS_MODEL_ID = DEFAULT_ELEVENLABS_MODEL.id;

export const ELEVENLABS_MODELS: ElevenLabsModel[] = [
  DEFAULT_ELEVENLABS_MODEL,
  { id: 'eleven_flash_v2_5', label: 'Flash v2.5 (fastest, lower cost)', endpoint: 'textToSpeech' },
  { id: 'eleven_v3', label: 'Eleven v3 (expressive, audio tags)', endpoint: 'textToSpeech' },
  { id: 'eleven_v4', label: 'Eleven v4 (most expressive, audio tags)', endpoint: 'textToDialogue' },
];

export function findElevenLabsModel(id: string | null | undefined): ElevenLabsModel | undefined {
  return id ? ELEVENLABS_MODELS.find((model) => model.id === id) : undefined;
}
