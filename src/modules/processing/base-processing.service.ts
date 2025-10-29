import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ObjectStorage } from '../storage/object-storage';
import { EncryptionService } from '../security/encryption.service';
import {
  ProcessingContext,
  ProcessingProgressUpdate,
  ProcessingStage,
} from './processing.types';
import {
  ProcessingJobPayload,
  ProcessingResult,
  ProcessingService,
} from './processing-queue';

export interface StoredAsset {
  processedLocation: string;
  encryptedDataKey: string;
  kmsKeyId: string;
  iv: string;
  authTag: string;
  contentType: string;
}

export abstract class BaseProcessingService implements ProcessingService {
  protected overlayBuffer?: Buffer;

  protected constructor(
    protected readonly objectStorage: ObjectStorage,
    protected readonly encryption: EncryptionService,
  ) {}

  abstract process(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult>;

  protected async recordProgress(
    context: ProcessingContext,
    update: ProcessingProgressUpdate,
  ): Promise<void> {
    await context.updateProgress(update);
  }

  protected async encryptAndStoreAsset(
    job: ProcessingJobPayload,
    key: string,
    content: Buffer,
    contentType: string,
    metadata: Record<string, string> = {},
    context?: ProcessingContext,
  ): Promise<StoredAsset> {
    if (context) {
      await this.recordProgress(context, {
        stage: ProcessingStage.ENCRYPTING_OUTPUT,
        message: 'Encrypting processed artifact',
      });
    }

    const { ciphertext, artifacts } = await this.encryption.encryptBuffer({
      data: content,
    });
    const bucket = process.env.PROCESSED_BUCKET ?? 'secure-processed';

    if (context) {
      await this.recordProgress(context, {
        stage: ProcessingStage.UPLOADING_OUTPUT,
        message: `Uploading encrypted artifact to s3://${bucket}/${key}`,
      });
    }

    const stored = await this.objectStorage.putObject({
      bucket,
      key,
      body: ciphertext,
      contentType,
      metadata: {
        sourceKey: job.sourceKey,
        sourceBucket: job.sourceBucket,
        uploadedBy: job.uploadedBy,
        ...(job.sourceLocation ? { sourceLocation: job.sourceLocation } : {}),
        ...(job.sourceEtag ? { sourceEtag: job.sourceEtag } : {}),
        ...metadata,
      },
    });

    return {
      processedLocation: stored.location,
      encryptedDataKey: artifacts.encryptedDataKey,
      kmsKeyId: artifacts.kmsKeyId,
      iv: artifacts.iv,
      authTag: artifacts.authTag,
      contentType,
    };
  }

  protected getOverlayBuffer(): Buffer {
    if (!this.overlayBuffer) {
      const overlayPath = resolve(
        __dirname,
        '..',
        '..',
        'Comptware-06-05.png',
      );
      this.overlayBuffer = readFileSync(overlayPath);
    }
    return this.overlayBuffer;
  }

  protected async storeOverlay(
    job: ProcessingJobPayload,
    context?: ProcessingContext,
  ): Promise<ProcessingResult['overlay']> {
    const overlayKey = `${job.sourceKey.replace(/\.[^/.]+$/, '')}/overlay.png`;
    const { ciphertext, artifacts } = await this.encryption.encryptBuffer({
      data: this.getOverlayBuffer(),
    });
    const bucket = process.env.PROCESSED_BUCKET ?? 'secure-processed';

    if (context) {
      await this.recordProgress(context, {
        stage: ProcessingStage.UPLOADING_OUTPUT,
        message: `Uploading encrypted overlay to s3://${bucket}/${overlayKey}`,
      });
    }

    const stored = await this.objectStorage.putObject({
      bucket,
      key: overlayKey,
      body: ciphertext,
      contentType: 'image/png',
      metadata: {
        overlaySource: 'Comptware-06-05.png',
        sourceKey: job.sourceKey,
        sourceBucket: job.sourceBucket,
        uploadedBy: job.uploadedBy,
        artifact: 'processed-overlay',
      },
    });

    return {
      location: stored.location,
      encryptedDataKey: artifacts.encryptedDataKey,
      kmsKeyId: artifacts.kmsKeyId,
      iv: artifacts.iv,
      authTag: artifacts.authTag,
      contentType: 'image/png',
    };
  }

  protected composeVideoWithOverlay(
    job: ProcessingJobPayload,
    options: {
      overlaySourceBucket?: string;
      overlaySourceKey?: string;
      captionSourceBucket?: string;
      captionSourceKey?: string;
    } = {},
  ): Buffer {
    const overlayBuffer = this.getOverlayBuffer();
    const baseKey = job.sourceKey.replace(/\.[^/.]+$/, '');
    const variants = [
      { bandwidth: 400000, width: 426, height: 240 },
      { bandwidth: 800000, width: 854, height: 480 },
      { bandwidth: 1400000, width: 1280, height: 720 },
      { bandwidth: 2800000, width: 1920, height: 1080 },
    ];

    const payload = {
      description:
        'Simulated composite output with overlay baked into every rendition. Replace with a real transcoding pipeline in production.',
      source: {
        bucket: job.sourceBucket,
        key: job.sourceKey,
        location: job.sourceLocation,
        etag: job.sourceEtag,
      },
      overlay: {
        asset: 'Comptware-06-05.png',
        sizeBytes: overlayBuffer.length,
        position: { x: 0, y: 0 },
        scale: 1,
        opacity: 0.85,
        appliedAt: new Date().toISOString(),
        userAttribution: this.buildOverlayDescriptor(job),
        ...(options.overlaySourceKey
          ? {
              source: {
                bucket:
                  options.overlaySourceBucket ??
                  process.env.TRANSCODE_ASSETS_BUCKET ??
                  process.env.PROCESSED_BUCKET ??
                  'secure-processed',
                key: options.overlaySourceKey,
              },
            }
          : {}),
      },
      textOverlay: {
        caption: `Uploaded by ${this.sanitizeText(job.uploadedBy)}`,
        style: {
          font: 'Inter SemiBold 32px',
          placement: 'top-left',
          padding: { x: 48, y: 48 },
          backgroundOpacity: 0.6,
        },
        ...(options.captionSourceKey
          ? {
              source: {
                bucket:
                  options.captionSourceBucket ??
                  process.env.TRANSCODE_ASSETS_BUCKET ??
                  process.env.PROCESSED_BUCKET ??
                  'secure-processed',
                key: options.captionSourceKey,
              },
            }
          : {}),
      },
      renditions: variants.map((variant, index) => ({
        bandwidth: variant.bandwidth,
        width: variant.width,
        height: variant.height,
        manifest: `${baseKey}/rendition-${index}.m3u8`,
        segments: Array.from({ length: 5 }, (_, segmentIndex) => ({
          uri: `${baseKey}/rendition-${index}/segment-${segmentIndex}.ts`,
          overlayApplied: true,
        })),
      })),
    };

    return Buffer.from(JSON.stringify(payload, null, 2));
  }

  protected buildOverlayDescriptor(job: ProcessingJobPayload) {
    return {
      logo: {
        asset: 'Comptware-06-05.png',
        placement: 'bottom-right',
        opacity: 0.85,
      },
      username: {
        text: this.sanitizeText(job.uploadedBy),
        font: 'Inter SemiBold 32px',
        placement: 'top-left',
        padding: { x: 24, y: 24 },
      },
    };
  }

  protected buildOverlayCaption(job: ProcessingJobPayload): string {
    const username = this.sanitizeText(job.uploadedBy);
    return [
      '1',
      '00:00:00,000 --> 99:59:59,000',
      `Uploaded by ${username}`,
      '',
    ].join('\r\n');
  }

  private sanitizeText(value?: string): string {
    const trimmed = value?.trim();
    if (!trimmed) {
      return 'Unknown user';
    }
    return trimmed.replace(/[\r\n]+/g, ' ');
  }

  protected deriveVideoArtifactKeys(sourceKey: string): {
    manifestKey: string;
    videoKey: string;
  } {
    const extensionMatch = sourceKey.match(/(\.[^./]+)$/);
    const extension = extensionMatch ? extensionMatch[1] : '';
    const baseKey = sourceKey.replace(/\.[^/.]+$/, '');
    const safeBase = baseKey === sourceKey ? sourceKey : baseKey;
    const safeExtension = extension || '.bin';
    return {
      manifestKey: `${safeBase}/composited.json`,
      videoKey: `${safeBase}/composited${safeExtension}`,
    };
  }
}