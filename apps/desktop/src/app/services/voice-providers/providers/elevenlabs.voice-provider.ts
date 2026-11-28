import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { VoiceProvider } from "../voice-provider.interface";
import { Voice } from "../voice.interface";
import { Injectable, Logger } from "@nestjs/common";
import { AudioData } from "../audio-data.interface";
import { writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { v4 as uuid } from "uuid";
import {
    DEFAULT_ELEVENLABS_MODEL,
    ElevenLabsModel,
    findElevenLabsModel,
} from "./elevenlabs-models";

type VoiceTweaks = NonNullable<Voice['tweaks']>;

const OUTPUT_FORMAT = 'mp3_44100_128';

@Injectable()
export class ElevenLabsVoiceProvider implements VoiceProvider {
  private logger = new Logger(ElevenLabsVoiceProvider.name);
    private readonly defaultModel: ElevenLabsModel;

    constructor(private readonly elevenLabsClient: ElevenLabsClient,
        defaultModelId?: string | null,
    ) {
        this.defaultModel = findElevenLabsModel(defaultModelId) ?? DEFAULT_ELEVENLABS_MODEL;
    }

    providerName = 'elevenlabs';

    async getVoices(): Promise<Voice[]> {

        const voices = await this.elevenLabsClient.voices.getAll();

        const output: Voice[] = [];
        for (const voice of voices.voices) {
            const voiceWithPreview = voice as typeof voice & { preview_url?: string };
            output.push({
                providerName: this.providerName,
                voiceId: voice.voiceId,
                voiceName: voice.name || 'unnamed_voice',
                displayName: voice.name || 'Unnamed Voice',
                previewUrl: voiceWithPreview.preview_url || undefined,
                language: voice.labels?.language || undefined,
                gender: voice.labels?.gender || undefined,
                description: voice.description || undefined,
                locale: voice.labels?.locale || undefined,
            });
        }

        return output;
    }

    // FUTURE: Might cache all the voices in memory or db and use that instead of calling the API each time
    async getVoiceById(id: string): Promise<Voice|null> {
        const voice = await this.elevenLabsClient.voices.get(id);
        const voiceWithPreview = voice as typeof voice & { preview_url?: string };
        return {
            providerName: this.providerName,
            voiceId: voice.voiceId,
            voiceName: voice.name || 'unnamed_voice',
            displayName: voice.name || 'Unnamed Voice',
            previewUrl: voiceWithPreview.preview_url || undefined,
            language: voice.labels?.language || undefined,
            gender: voice.labels?.gender || undefined,
            description: voice.description || undefined,
            locale: voice.labels?.locale || undefined,
        };
    }

    async getRenderedMessage(message: string, voice: Voice): Promise<AudioData> {
        const model = this.resolveModel(voice.tweaks);

        const audioStream = model.endpoint === 'textToDialogue'
            ? await this.renderViaDialogue(message, voice, model.id)
            : await this.renderViaTextToSpeech(message, voice, model.id);

        const audioBuffer = await this.collectStream(audioStream);

        // Write buffer to temporary file
        const fileName = `${uuid()}.mp3`;
        const tempFilePath = join(tmpdir(), fileName);
        writeFileSync(tempFilePath, audioBuffer);

        return {
            message,
            voice,
            audioFilePath: tempFilePath,
        };
    }

    private resolveModel(tweaks: Voice['tweaks']): ElevenLabsModel {
        const overrideId = tweaks?.elevenLabsModel;
        if (!overrideId) {
            return this.defaultModel;
        }
        const override = findElevenLabsModel(overrideId);
        if (!override) {
            this.logger.warn(`Unknown ElevenLabs model '${overrideId}', using ${this.defaultModel.id}`);
            return this.defaultModel;
        }
        return override;
    }

    private renderViaTextToSpeech(message: string, voice: Voice, modelId: string): Promise<ReadableStream<Uint8Array>> {
        const tweaks = voice.tweaks;
        const convertOptions: {
            text: string;
            modelId: string;
            outputFormat: typeof OUTPUT_FORMAT;
            voiceSettings?: {
                stability?: number;
                similarityBoost?: number;
                style?: number;
                useSpeakerBoost?: boolean;
                speed?: number;
            };
        } = {
            text: message,
            modelId,
            outputFormat: OUTPUT_FORMAT,
        };

        if (tweaks && this.hasTextToSpeechTweaks(tweaks)) {
            convertOptions.voiceSettings = {
                stability: tweaks.elevenLabsStability,
                similarityBoost: tweaks.elevenLabsSimilarityBoost,
                style: tweaks.elevenLabsStyle,
                useSpeakerBoost: tweaks.elevenLabsUseSpeakerBoost,
                speed: tweaks.speed,
            };
        }

        return this.elevenLabsClient.textToSpeech.convert(voice.voiceId, convertOptions);
    }

    private renderViaDialogue(message: string, voice: Voice, modelId: string): Promise<ReadableStream<Uint8Array>> {
        const tweaks = voice.tweaks;
        const convertOptions: {
            inputs: { text: string; voiceId: string }[];
            modelId: string;
            outputFormat: typeof OUTPUT_FORMAT;
            settings?: {
                stability?: number;
                similarity?: number;
                cloneStrength?: number;
            };
        } = {
            inputs: [{ text: message, voiceId: voice.voiceId }],
            modelId,
            outputFormat: OUTPUT_FORMAT,
        };

        if (tweaks?.speed != null && tweaks.speed !== 1) {
            this.logger.warn(`Ignoring speed ${tweaks.speed} for ${modelId}: the Text to Dialogue API has no speed setting`);
        }

        if (tweaks && this.hasDialogueTweaks(tweaks)) {
            convertOptions.settings = {
                stability: tweaks.elevenLabsStability,
                similarity: tweaks.elevenLabsSimilarityBoost,
                cloneStrength: tweaks.elevenLabsCloneStrength,
            };
        }

        return this.elevenLabsClient.textToDialogue.convert(convertOptions);
    }

    private async collectStream(audioStream: ReadableStream<Uint8Array>): Promise<Buffer> {
        const chunks: Buffer[] = [];
        const reader = audioStream.getReader();

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(Buffer.from(value));
            }
        } finally {
            reader.releaseLock();
        }

        return Buffer.concat(chunks);
    }

    private hasTextToSpeechTweaks(tweaks: VoiceTweaks): boolean {
        return (
            tweaks.speed != null ||
            tweaks.elevenLabsStability != null ||
            tweaks.elevenLabsSimilarityBoost != null ||
            tweaks.elevenLabsStyle != null ||
            tweaks.elevenLabsUseSpeakerBoost != null
        );
    }

    private hasDialogueTweaks(tweaks: VoiceTweaks): boolean {
        return (
            tweaks.elevenLabsStability != null ||
            tweaks.elevenLabsSimilarityBoost != null ||
            tweaks.elevenLabsCloneStrength != null
        );
    }
}
