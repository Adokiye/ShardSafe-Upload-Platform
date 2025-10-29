import type {
  CreateJobCommandInput,
  GetJobCommandInput,
} from '@aws-sdk/client-mediaconvert';
import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ObjectStorage } from '../storage/object-storage';
import { EncryptionService } from '../security/encryption.service';
import { ProcessingJobPayload, ProcessingResult } from './processing-queue';
import { DeterministicProcessingService } from './deterministic-processing.service';
import { ProcessingContext, ProcessingStage } from './processing.types';

interface MediaConvertClientLike {
  send(command: any): Promise<any>;
}

type MediaConvertModule = typeof import('@aws-sdk/client-mediaconvert');

export interface AwsMediaConvertProcessingOptions {
  client?: MediaConvertClientLike;
  roleArn?: string;
  queueArn?: string;
  endpoint?: string;
  region?: string;
  outputBucket?: string;
  overlayBucket?: string;
  overlayKey?: string;
  pollingIntervalMs?: number;
  maxWaitMs?: number;
  /**
   * Optional HTTPS image URL to use as the overlay source.
   * We fetch it, validate/convert as needed, and re-host to S3 with a .png key for MediaConvert.
   */
  overlayTestUrl?: string;
}

export class AwsMediaConvertProcessingService extends DeterministicProcessingService {
  private client?: MediaConvertClientLike;
  private module?: MediaConvertModule;
  private readonly logger = new Logger(AwsMediaConvertProcessingService.name);
  private readonly roleArn: string;
  private readonly queueArn?: string;
  private readonly endpoint?: string;
  private readonly region: string;
  private readonly outputBucket: string;
  private readonly overlayBucket: string;
  private readonly overlayKey: string;
  private readonly pollingIntervalMs: number;
  private readonly maxWaitMs: number;
  private readonly captionSelectorName = 'BurnInOverlayCaptions';
  private overlayTestUrl?: string;

  /** Guaranteed accessible fallback image (your request) */
  private static readonly FALLBACK_JPEG_URL =
    'https://i.ibb.co/hFGqm0vg/Screenshot-2025-10-26-at-19-32-13.png';

  constructor(
    objectStorage: ObjectStorage,
    encryption: EncryptionService,
    private readonly options: AwsMediaConvertProcessingOptions = {},
  ) {
    super(objectStorage, encryption);
    this.roleArn = options.roleArn ?? process.env.MEDIACONVERT_ROLE_ARN ?? '';
    if (!this.roleArn) {
      throw new Error(
        'MEDIACONVERT_ROLE_ARN must be configured to submit MediaConvert jobs',
      );
    }
    this.queueArn = options.queueArn ?? process.env.MEDIACONVERT_QUEUE_ARN;
    this.endpoint = options.endpoint ?? process.env.MEDIACONVERT_ENDPOINT;
    this.region =
      options.region ??
      process.env.AWS_REGION ??
      process.env.AWS_DEFAULT_REGION ??
      'us-east-1';
    this.outputBucket =
      options.outputBucket ??
      process.env.PROCESSED_BUCKET ??
      process.env.TRANSCODE_OUTPUT_BUCKET ??
      'secure-processed';
    this.overlayBucket =
      options.overlayBucket ??
      process.env.TRANSCODE_ASSETS_BUCKET ??
      this.outputBucket;
    this.overlayKey = options.overlayKey ?? 'overlays/Comptware-06-05.png';
    this.pollingIntervalMs = options.pollingIntervalMs ?? 5000;
    this.maxWaitMs = options.maxWaitMs ?? 30 * 60 * 1000; // 30 minutes

    this.overlayTestUrl = options.overlayTestUrl;
  }

  async process(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult> {
    if (!job.mimeType.startsWith('video/')) {
      return super.process(job, context);
    }
    return this.processVideoWithMediaConvert(job, context);
  }

  private async processVideoWithMediaConvert(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult> {
    await this.recordProgress(context, {
      stage: ProcessingStage.PREPARING,
      message: 'Preparing AWS MediaConvert job configuration',
      progressPercent: 5,
      metadata: { mimeType: job.mimeType },
    });

    const assets = await this.prepareOverlayAssets(job, context);

    const manifest = this.composeVideoWithOverlay(job, {
      overlaySourceBucket: this.overlayBucket,
      overlaySourceKey: assets.overlayKey,
      captionSourceBucket: this.overlayBucket,
      captionSourceKey: assets.captionsKey,
    });
    const { manifestKey, videoKey } = this.deriveVideoArtifactKeys(
      job.sourceKey,
    );

    await this.encryptAndStoreAsset(
      job,
      manifestKey,
      manifest,
      'application/json',
      {
        artifact: 'processing-manifest',
        pipeline: 'mediaconvert',
      },
      context,
    );

    const jobInput = await this.buildCreateJobInput(job, assets);

    await this.recordProgress(context, {
      stage: ProcessingStage.SUBMITTING_JOB,
      message: 'Submitting MediaConvert job',
      progressPercent: 15,
    });

    const jobId = await this.submitJob(jobInput, context);

    const { outputUri } = await this.waitForCompletion(jobId, context);

    await this.recordProgress(context, {
      stage: ProcessingStage.RETRIEVING_OUTPUT,
      message: `Retrieving MediaConvert output ${outputUri}`,
      progressPercent: 88,
      metadata: { mediaconvertOutput: outputUri },
    });

    const { bucket, key } = this.parseS3Uri(outputUri);
    const outputObject = await this.objectStorage.getObject({
      bucket,
      key,
    });

    const asset = await this.encryptAndStoreAsset(
      job,
      videoKey,
      outputObject.body,
      outputObject.contentType ?? job.mimeType ?? 'video/mp4',
      {
        artifact: 'mediaconvert-video',
        mediaconvertJobId: jobId,
        mediaconvertOutput: outputUri,
        mediaconvertOverlay: assets.overlayUri,
        mediaconvertCaptions: assets.captionsUri,
      },
      context,
    );

    if (typeof (outputObject as any).body?.length === 'number') {
      await this.recordProgress(context, {
        stage: ProcessingStage.UPLOADING_OUTPUT,
        bytesProcessed: (outputObject as any).body.length,
        bytesTotal: (outputObject as any).body.length,
      });
    }

    const overlay = await this.storeOverlay(job, context);

    await this.cleanupTemporaryArtifacts(context, [
      {
        bucket,
        key,
        description: 'MediaConvert output object',
      },
      {
        bucket: this.overlayBucket,
        key: assets.overlayKey,
        description: 'temporary overlay asset',
      },
      {
        bucket: this.overlayBucket,
        key: assets.captionsKey,
        description: 'temporary caption asset',
      },
      {
        bucket: job.sourceBucket,
        key: job.sourceKey,
        description: 'original uploaded object',
      },
    ]);

    await this.recordProgress(context, {
      stage: ProcessingStage.COMPLETED,
      message: 'AWS MediaConvert processing completed',
      progressPercent: 100,
    });

    return {
      ...asset,
      overlay,
    };
  }

  private async prepareOverlayAssets(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<{
    overlayKey: string;   // S3 key we uploaded (always .png)
    overlayUri: string;   // S3 URI we give to MediaConvert
    captionsKey: string;
    captionsUri: string;
  }> {
    const basePrefix = job.sourceKey.replace(/\.[^/.]+$/, '');
    const uniqueSuffix = job.sessionId ?? randomUUID();
    const overlayKey = `${basePrefix}/mediaconvert/overlay-${uniqueSuffix}.png`;
    const captionsKey = `${basePrefix}/mediaconvert/captions-${uniqueSuffix}.srt`;

    // try fetch user URL first; if bad, use all access JPEG fallback; convert to PNG
    let pngBuffer: Buffer | null = null;

    const tryFetchToPng = async (url: string): Promise<Buffer | null> => {
      try {
        const res = await fetch(url, { redirect: 'follow' as any });
        if (!res.ok) return null;
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const buf = Buffer.from(await res.arrayBuffer());

        // If already PNG and valid, keep as-is
        if (contentType.includes('image/png') && this.looksLikePng(buf)) {
          await this.recordProgress(context, {
            stage: ProcessingStage.PREPARING,
            message: `Fetched PNG overlay (${buf.length} bytes)`,
            metadata: {
              overlayContentType: contentType,
              overlayBytes: String(buf.length),
            },
            progressPercent: 7,
          });
          return buf;
        }

        // If JPEG/JPG, convert to PNG using sharp if available
        if (contentType.includes('image/jpeg') || contentType.includes('image/jpg')) {
          try {
            const sharpMod: any = await import('sharp');
            const sharpFn: any = sharpMod.default ?? sharpMod;
            const png = await sharpFn(buf).png().toBuffer();
            await this.recordProgress(context, {
              stage: ProcessingStage.PREPARING,
              message: `Converted JPEG overlay to PNG (${png.length} bytes)`,
              metadata: {
                overlayContentType: 'image/png',
                overlayBytes: String(png.length),
                convertedFrom: contentType,
              },
              progressPercent: 7,
            });
            return png;
          } catch (e) {
            await this.recordProgress(context, {
              stage: ProcessingStage.PREPARING,
              message: 'sharp not available; falling back to built-in PNG',
              metadata: { sharpMissing: 'true' },
              progressPercent: 7,
            });
            return null;
          }
        }

        // Unknown image type: try to sniff PNG header
        if (this.looksLikePng(buf)) {
            await this.recordProgress(context, {
              stage: ProcessingStage.PREPARING,
              message: `Sniffed PNG overlay (${buf.length} bytes)`,
              metadata: {
                overlayContentType: 'image/png?',
                overlayBytes: String(buf.length),
              },
              progressPercent: 7,
            });
          return buf;
        }
        return null;
      } catch {
        return null;
      }
    };

    // 1) User-provided URL first (if any)
    if (this.overlayTestUrl && /^https?:\/\//i.test(this.overlayTestUrl)) {
      pngBuffer = await tryFetchToPng(this.overlayTestUrl);
    }

    // 2) If not usable, try your all access JPEG fallback
    if (!pngBuffer) {
      pngBuffer = await tryFetchToPng(AwsMediaConvertProcessingService.FALLBACK_JPEG_URL);
    }

    // 3) Last resort: built-in red PNG buffer
    if (!pngBuffer) {
      pngBuffer = this.getOverlayBuffer();
      await this.recordProgress(context, {
        stage: ProcessingStage.PREPARING,
        message: `Using built-in red PNG overlay (${pngBuffer.length} bytes)`,
        progressPercent: 8,
      });
    }

    // Upload the final PNG (valid .png key so MC passes extension check)
    await this.recordProgress(context, {
      stage: ProcessingStage.PREPARING,
      message: `Uploading overlay to s3://${this.overlayBucket}/${overlayKey}`,
      progressPercent: 9,
    });

    await this.objectStorage.putObject({
      bucket: this.overlayBucket,
      key: overlayKey,
      body: pngBuffer,
      contentType: 'image/png',
      metadata: {
        artifact: 'mediaconvert-overlay-source',
        uploadedBy: job.uploadedBy,
        sourceUrl: this.overlayTestUrl ?? AwsMediaConvertProcessingService.FALLBACK_JPEG_URL,
      },
    });

    // Upload captions (optional; not used by ImageInserter but kept for parity)
    await this.recordProgress(context, {
      stage: ProcessingStage.PREPARING,
      message: `Uploading caption burn-in file to s3://${this.overlayBucket}/${captionsKey}`,
      progressPercent: 12,
    });

    const captionBody = Buffer.from(this.buildOverlayCaption(job));
    await this.objectStorage.putObject({
      bucket: this.overlayBucket,
      key: captionsKey,
      body: captionBody,
      contentType: 'application/x-subrip',
      metadata: {
        artifact: 'mediaconvert-overlay-caption',
        uploadedBy: job.uploadedBy,
      },
    });

    const overlayUri = `s3://${this.overlayBucket}/${overlayKey}`;
    const captionsUri = `s3://${this.overlayBucket}/${captionsKey}`;
    return { overlayKey, overlayUri, captionsKey, captionsUri };
  }

  private looksLikePng(buf: Buffer): boolean {
    if (!buf || buf.length < 8) return false;
    // PNG signature: 89 50 4E 47 0D 0A 1A 0A
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }

  private async submitJob(
    jobInput: CreateJobCommandInput,
    context: ProcessingContext,
  ): Promise<string> {
    const client = await this.getClient();
    const module = await this.loadModule();
    const command = new module.CreateJobCommand(jobInput);
    const response = await client.send(command);
    const jobId = response.Job?.Id;
    if (!jobId) {
      throw new Error('MediaConvert did not return a job id');
    }
    await this.recordProgress(context, {
      stage: ProcessingStage.SUBMITTING_JOB,
      message: `MediaConvert job ${jobId} created`,
      progressPercent: 20,
      metadata: { mediaconvertJobId: jobId },
    });
    return jobId;
  }

  private async waitForCompletion(
    jobId: string,
    context: ProcessingContext,
  ): Promise<{ outputUri: string }> {
    const start = Date.now();
    const client = await this.getClient();
    const module = await this.loadModule();
    const commandInput: GetJobCommandInput = { Id: jobId };
    let lastPercent = 0;

    while (true) {
      const command = new module.GetJobCommand(commandInput);
      const response = await client.send(command);
      const job = (response as any).Job;
      if (!job) {
        throw new Error(`MediaConvert job ${jobId} not found`);
      }

      const status: string = job.Status ?? 'UNKNOWN';
      const percent: number = job.JobPercentComplete ?? lastPercent;
      lastPercent = percent;

      await this.recordProgress(context, {
        stage: ProcessingStage.TRANSCODING,
        message: `MediaConvert status: ${status}`,
        progressPercent: 20 + Math.min(60, percent * 0.6),
        metadata: {
          mediaconvertStatus: status,
          mediaconvertJobId: jobId,
        },
      });

      if (status === 'COMPLETE') {
        // messages (array-safe)
        const msgs = this.asArray<any>(job.Messages)
          .map((m) => m?.Text ?? m?.Message ?? (typeof m === 'string' ? m : ''))
          .filter(Boolean);
        const msgJoined = msgs.join(' | ');
        if (msgJoined) {
          await this.recordProgress(context, {
            stage: ProcessingStage.TRANSCODING,
            message: `MediaConvert completed with messages: ${msgJoined}`,
            metadata: { mediaconvertMessages: msgJoined },
            progressPercent: 80,
          });
        }

        // Output paths (array-safe)
        const outputPaths: string[] = this.asArray<any>(job.OutputGroupDetails)
          .flatMap((g) => this.asArray<any>(g?.OutputDetails))
          .flatMap((d) => this.asArray<string>(d?.OutputFilePaths))
          .filter(Boolean);

        if (outputPaths.length) {
          return { outputUri: outputPaths[0] };
        }

        // Fallback: compute expected key and probe via getObject()
        const group = this.asArray<any>(job.Settings?.OutputGroups)[0];
        const firstOut = this.asArray<any>(group?.Outputs)[0] ?? {};
        const container: string = firstOut?.ContainerSettings?.Container ?? 'MP4';
        const nameMod: string = firstOut?.NameModifier ?? '';
        const dest: string =
          group?.OutputGroupSettings?.FileGroupSettings?.Destination ??
          `s3://${this.outputBucket}/`;

        const inputUri = this.asArray<any>(job.Settings?.Inputs)[0]?.FileInput;
        if (!inputUri) {
          throw new Error(
            `MediaConvert job ${jobId} has no Inputs[0].FileInput to derive output`,
          );
        }

        const destination = dest.replace(/(?<!\/)$/, '/');
        const expected = this.expectedFilePathFromSettings({
          inputUri,
          destination,
          container,
          nameModifier: nameMod,
        });

        const { bucket, key } = this.parseS3Uri(expected);
        try {
          await this.objectStorage.getObject({ bucket, key });
          return { outputUri: expected };
        } catch {
          throw new Error(
            `MediaConvert job ${jobId} completed but did not report outputs and expected file not found at ${expected}`,
          );
        }
      }

      if (status === 'ERROR') {
        const message =
          job.ErrorMessage ??
          this.asArray<any>(job.Messages)
            .map((e) => e?.Text ?? e?.Message ?? '')
            .filter(Boolean)
            .join('; ') ??
          'MediaConvert reported an error';
        throw new Error(`MediaConvert job ${jobId} failed: ${message}`);
      }

      if (Date.now() - start > this.maxWaitMs) {
        throw new Error(
          `Timed out waiting for MediaConvert job ${jobId} to complete`,
        );
      }

      await new Promise((resolve) =>
        setTimeout(resolve, this.pollingIntervalMs),
      );
    }
  }

  private async cleanupTemporaryArtifacts(
    context: ProcessingContext,
    targets: { bucket: string; key: string; description: string }[],
  ): Promise<void> {
    const unique = targets.filter(
      (item): item is { bucket: string; key: string; description: string } =>
        Boolean(item.bucket && item.key),
    );

    if (!unique.length) {
      return;
    }

    await this.recordProgress(context, {
      stage: ProcessingStage.UPLOADING_OUTPUT,
      message: 'Removing temporary MediaConvert artifacts',
      progressPercent: 92,
    });

    const seen = new Set<string>();

    await Promise.all(
      unique.map(async (target) => {
        const key = `${target.bucket}:::${target.key}`;
        if (seen.has(key)) {
          return;
        }
        seen.add(key);

        try {
          await this.objectStorage.deleteObject({
            bucket: target.bucket,
            key: target.key,
          });
          this.logger.log(
            `Deleted ${target.description} at s3://${target.bucket}/${target.key}`,
          );
        } catch (error) {
          this.logger.warn(
            `Unable to delete ${target.description} at s3://${target.bucket}/${target.key}: ${(
              error as Error
            ).message}`,
          );
        }
      }),
    );
  }

  private async loadModule(): Promise<MediaConvertModule> {
    if (this.module) return this.module;
    this.module = await import('@aws-sdk/client-mediaconvert');
    return this.module;
  }

  private async getClient(): Promise<MediaConvertClientLike> {
    if (this.options.client) return this.options.client;
    if (this.client) return this.client;
    const module = await this.loadModule();
    this.client = new module.MediaConvertClient({
      region: this.region,
      endpoint: this.endpoint,
    });
    return this.client;
  }

  private expectedFilePathFromSettings({
    inputUri,
    destination,
    container,
    nameModifier = '',
  }: {
    inputUri: string;
    destination: string;
    container: string;
    nameModifier?: string;
  }): string {
    const ext = String(container || 'MP4').toLowerCase();
    const inputKey = this.parseS3Uri(inputUri).key;
    const base = inputKey.split('/').pop()!.replace(/\.[^/.]+$/, '');
    const file = `${base}${nameModifier || ''}.${ext}`;
    return `${destination}${file}`;
  }

  private async buildCreateJobInput(
    job: ProcessingJobPayload,
    assets: {
      overlayUri: string; // S3 URI (.png)
      captionsUri: string;
    },
  ): Promise<CreateJobCommandInput> {
    const destinationPrefix = `${job.sourceKey.replace(
      /\.[^/.]+$/,
      '',
    )}/mediaconvert/`;
    const destination = `s3://${this.outputBucket}/${destinationPrefix}`.replace(
      /(?<!\/)$/,
      '/',
    );
    const inputUri = `s3://${job.sourceBucket}/${job.sourceKey}`;
    const AUDIO_SELECTOR_NAME = 'Audio Selector 1';

    const input: CreateJobCommandInput = {
      Role: this.roleArn,
      Settings: {
        TimecodeConfig: { Source: 'ZEROBASED' },
        Inputs: [
          {
            FileInput: inputUri,
            AudioSelectors: {
              [AUDIO_SELECTOR_NAME]: { DefaultSelection: 'DEFAULT' },
            },
            VideoSelector: {},
            FilterEnable: 'AUTO',
          },
        ],
        OutputGroups: [
          {
            Name: 'File Group',
            OutputGroupSettings: {
              Type: 'FILE_GROUP_SETTINGS',
              FileGroupSettings: {
                Destination: destination,
              },
            },
            Outputs: [
              {
                ContainerSettings: {
                  Container: 'MP4',
                  Mp4Settings: {
                    CslgAtom: 'INCLUDE',
                    FreeSpaceBox: 'EXCLUDE',
                    MoovPlacement: 'PROGRESSIVE_DOWNLOAD',
                  },
                },
                VideoDescription: {
                  CodecSettings: {
                    Codec: 'H_264',
                    H264Settings: {
                      RateControlMode: 'QVBR',
                      QvbrSettings: { QvbrQualityLevel: 8 },
                      MaxBitrate: 5_000_000,
                      GopSize: 90,
                      GopSizeUnits: 'FRAMES',
                      GopClosedCadence: 1,
                      NumberBFramesBetweenReferenceFrames: 2,
                      GopBReference: 'DISABLED',
                      HrdBufferInitialFillPercentage: 90,
                      SceneChangeDetect: 'ENABLED',
                      AdaptiveQuantization: 'HIGH',
                      ParControl: 'INITIALIZE_FROM_SOURCE',
                      SlowPal: 'DISABLED',
                      Telecine: 'NONE',
                    },
                  },
                  VideoPreprocessors: {
                    ImageInserter: {
                      InsertableImages: [
                        {
                          ImageInserterInput: assets.overlayUri,
                          Layer: 1,
                          Opacity: 100,
                          StartTime: '00:00:00:00',
                          FadeIn: 0,
                          FadeOut: 0,
                          Duration: 24 * 60 * 60 * 1000, // long enough; MC clamps to clip
                          Width: 200,
                          Height: 200,
                          ImageX: 24,
                          ImageY: 24,
                        },
                      ],
                    },
                  },
                },
                AudioDescriptions: [
                  {
                    AudioSourceName: AUDIO_SELECTOR_NAME,
                    AudioTypeControl: 'FOLLOW_INPUT',
                    CodecSettings: {
                      Codec: 'AAC',
                      AacSettings: {
                        Bitrate: 96_000,
                        CodingMode: 'CODING_MODE_2_0',
                        SampleRate: 48_000,
                      },
                    },
                  },
                ],
                NameModifier: '_composited',
              },
            ],
          },
        ],
      },
      UserMetadata: {
        sessionId: job.sessionId,
        sourceKey: job.sourceKey,
        uploadedBy: job.uploadedBy,
        overlayUriUsed: String(assets.overlayUri),
      },
      StatusUpdateInterval: 'SECONDS_60',
    } as CreateJobCommandInput;

    if (this.queueArn) {
      (input as any).Queue = this.queueArn;
    }

    return input;
  }

  private parseS3Uri(uri: string): { bucket: string; key: string } {
    if (!uri.startsWith('s3://')) {
      throw new Error(`Expected s3:// URI but received ${uri}`);
    }
    const withoutScheme = uri.slice('s3://'.length);
    const [bucket, ...keyParts] = withoutScheme.split('/');
    if (!bucket || keyParts.length === 0) {
      throw new Error(`Invalid S3 URI: ${uri}`);
    }
    return { bucket, key: keyParts.join('/') };
  }

  private asArray<T = any>(v: any): T[] {
    if (v == null) return [];
    return Array.isArray(v) ? v : [v];
  }

  // Built-in 200x200 solid red PNG (last-resort)
  getOverlayBuffer(): Buffer {
    const b64 =
      'iVBORw0KGgoAAAANSUhEUgAAAMgAAADICAYAAABW8VVWAAAAGXRFWHRTb2Z0d2FyZQBBZG9iZSBJ' +
      'bWFnZVJlYWR5ccllPAAABQFJREFUeNrs3cENgkAQRdGbr0i2gKqQ3y0w4G8w7KjS2m5Vb4yN2m3j' +
      'g3wQd4b6b2x4gD8sV3o0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPg1l0wA' +
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgH8B' +
      'Jxq2nSxw0QAAAABJRU5ErkJggg==';
    return Buffer.from(b64, 'base64');
  }
}