import { ObjectStorage } from '../storage/object-storage';
import { EncryptionService } from '../security/encryption.service';
import { ProcessingJobPayload, ProcessingResult } from './processing-queue';
import { BaseProcessingService } from './base-processing.service';
import {
  ProcessingContext,
  ProcessingStage,
} from './processing.types';

export class DeterministicProcessingService extends BaseProcessingService {
  constructor(
    objectStorage: ObjectStorage,
    encryption: EncryptionService,
  ) {
    super(objectStorage, encryption);
  }

  async process(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult> {
    await this.recordProgress(context, {
      stage: ProcessingStage.PREPARING,
      message: 'Preparing deterministic processing plan',
      progressPercent: 5,
      metadata: { mimeType: job.mimeType },
    });

    if (job.mimeType.startsWith('image/')) {
      return this.processImage(job, context);
    }
    if (job.mimeType.startsWith('video/')) {
      return this.processVideo(job, context);
    }
    return this.processGeneric(job, context);
  }

  private async processImage(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult> {
    await this.recordProgress(context, {
      stage: ProcessingStage.PREPARING,
      message: 'Generating image renditions manifest',
      progressPercent: 15,
    });

    const outputKey = `${job.sourceKey.replace(/\.[^/.]+$/, '')}/image.json`;
    const content = Buffer.from(
      JSON.stringify(
        {
          job,
          renditions: [
            {
              width: 1920,
              height: 1080,
              type: 'watermarked',
              overlay: this.buildOverlayDescriptor(job),
            },
            {
              width: 1024,
              height: 768,
              type: 'standard',
            },
            {
              width: 640,
              height: 480,
              type: 'thumbnail',
            },
          ],
        },
        null,
        2,
      ),
    );

    const asset = await this.encryptAndStoreAsset(
      job,
      outputKey,
      content,
      'application/json',
      {},
      context,
    );

    const overlay = await this.storeOverlay(job, context);

    await this.recordProgress(context, {
      stage: ProcessingStage.COMPLETED,
      message: 'Image processing completed',
      progressPercent: 100,
    });

    return {
      ...asset,
      overlay,
    };
  }

  private async processVideo(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult> {
    await this.recordProgress(context, {
      stage: ProcessingStage.PREPARING,
      message: 'Composing overlay manifest for video',
      progressPercent: 10,
    });

    const manifest = this.composeVideoWithOverlay(job);
    const { manifestKey, videoKey } = this.deriveVideoArtifactKeys(job.sourceKey);

    await this.encryptAndStoreAsset(
      job,
      manifestKey,
      manifest,
      'application/json',
      {
        artifact: 'processing-manifest',
      },
      context,
    );

    await this.recordProgress(context, {
      stage: ProcessingStage.DOWNLOADING_SOURCE,
      message: `Fetching original upload from s3://${job.sourceBucket}/${job.sourceKey}`,
      progressPercent: 30,
    });

    const sourceObject = await this.objectStorage.getObject({
      bucket: job.sourceBucket,
      key: job.sourceKey,
    });

    await this.recordProgress(context, {
      stage: ProcessingStage.ENCRYPTING_OUTPUT,
      message: 'Encrypting composited video for storage',
      progressPercent: 65,
    });

    const asset = await this.encryptAndStoreAsset(
      job,
      videoKey,
      sourceObject.body,
      sourceObject.contentType ?? job.mimeType ?? 'application/octet-stream',
      {
        artifact: 'processed-video',
        processingManifest: manifestKey,
      },
      context,
    );

    const overlay = await this.storeOverlay(job, context);

    await this.recordProgress(context, {
      stage: ProcessingStage.COMPLETED,
      message: 'Deterministic video processing completed',
      progressPercent: 100,
    });

    return {
      ...asset,
      overlay,
    };
  }

  private async processGeneric(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult> {
    await this.recordProgress(context, {
      stage: ProcessingStage.PREPARING,
      message: 'Documenting generic processing manifest',
      progressPercent: 10,
    });

    const manifest = Buffer.from(
      JSON.stringify(
        {
          job,
          note: 'Generic processing completed. Asset stored without transformation.',
          overlay: this.buildOverlayDescriptor(job),
        },
        null,
        2,
      ),
    );
    const outputKey = `${job.sourceKey.replace(/\.[^/.]+$/, '')}/manifest.json`;
    const asset = await this.encryptAndStoreAsset(
      job,
      outputKey,
      manifest,
      'application/json',
      {},
      context,
    );
    const overlay = await this.storeOverlay(job, context);

    await this.recordProgress(context, {
      stage: ProcessingStage.COMPLETED,
      message: 'Generic asset processing completed',
      progressPercent: 100,
    });

    return {
      ...asset,
      overlay,
    };
  }
}