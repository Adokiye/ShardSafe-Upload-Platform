import { createHash, randomUUID } from 'crypto';
import { UploadSessionsService } from './upload-sessions.service';
import { InMemoryUploadSessionRepository } from './repositories/in-memory-upload-session.repository';
import { InMemoryProcessingQueue } from '../processing/in-memory-processing-queue';
import { LocalKmsEncryptionService } from '../security/local-kms-encryption.service';
import { DeterministicProcessingService } from '../processing/deterministic-processing.service';
import { LocalProcessingWorker } from '../processing/local-processing-worker';
import { MonitoringReporter } from '../processing/monitoring-reporter';
import {
  ListPartsResult,
  MultipartPart,
  MultipartUploadDescriptor,
  MultipartUploadStorage,
} from '../storage/s3-multipart.storage';
import { ObjectPutResult, ObjectStorage } from '../storage/object-storage';

class InMemoryObjectStorage implements ObjectStorage {
  private readonly store = new Map<string, {
    body: Buffer;
    contentType: string;
    metadata?: Record<string, string>;
  }>();

  async putObject(params: {
    bucket: string;
    key: string;
    body: Buffer;
    contentType: string;
    metadata?: Record<string, string> | undefined;
  }): Promise<ObjectPutResult> {
    const storageKey = this.buildKey(params.bucket, params.key);
    this.store.set(storageKey, {
      body: Buffer.from(params.body),
      contentType: params.contentType,
      metadata: params.metadata,
    });
    const etag = createHash('md5').update(params.body).digest('hex');
    return {
      location: `s3://${params.bucket}/${params.key}`,
      etag,
    };
  }

  async getObject(params: {
    bucket: string;
    key: string;
  }): Promise<{
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }> {
    const storageKey = this.buildKey(params.bucket, params.key);
    const record = this.store.get(storageKey);
    if (!record) {
      throw new Error(`Object ${params.bucket}/${params.key} not found`);
    }
    return {
      body: Buffer.from(record.body),
      contentType: record.contentType,
      metadata: record.metadata,
    };
  }

  async deleteObject(params: { bucket: string; key: string }): Promise<void> {
    const storageKey = this.buildKey(params.bucket, params.key);
    this.store.delete(storageKey);
  }

  private buildKey(bucket: string, key: string): string {
    return `${bucket}:::${key}`;
  }
}

class InMemoryMultipartUploadStorage
  implements MultipartUploadStorage
{
  private readonly uploads = new Map<string, {
    descriptor: MultipartUploadDescriptor;
    parts: Map<number, {
      etag: string;
      size: number;
      body: Buffer;
    }>;
  }>();

  private readonly partSize: number;

  constructor(partSize = 5 * 1024 * 1024) {
    this.partSize = partSize;
  }

  async createMultipartUpload(params: {
    bucket: string;
    key: string;
    contentType: string;
    checksum?: string | undefined;
    metadata?: Record<string, string> | undefined;
  }): Promise<MultipartUploadDescriptor> {
    const descriptor: MultipartUploadDescriptor = {
      uploadId: randomUUID(),
      key: params.key,
      bucket: params.bucket,
      partSize: this.partSize,
    };
    this.uploads.set(descriptor.uploadId, {
      descriptor,
      parts: new Map(),
    });
    return descriptor;
  }

  async generatePresignedPartUrl(params: {
    bucket: string;
    key: string;
    uploadId: string;
    partNumber: number;
    expiresInSeconds?: number | undefined;
  }): Promise<{ url: string; headers?: Record<string, string> | undefined }> {
    return {
      url: `https://example.com/${encodeURIComponent(params.uploadId)}?partNumber=${params.partNumber}`,
    };
  }

  async completeMultipartUpload(params: {
    bucket: string;
    key: string;
    uploadId: string;
    parts: MultipartPart[];
  }): Promise<{ location: string; etag: string }> {
    const state = this.uploads.get(params.uploadId);
    if (!state) {
      throw new Error('Unknown upload');
    }
    const buffers = params.parts
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((part) => {
        const recorded = state.parts.get(part.partNumber);
        if (!recorded) {
          throw new Error(`Missing part ${part.partNumber}`);
        }
        return recorded.body;
      });
    const aggregate = Buffer.concat(buffers);
    const etag = createHash('md5').update(aggregate).digest('hex');
    return {
      location: `s3://${params.bucket}/${params.key}`,
      etag,
    };
  }

  async abortMultipartUpload(params: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<void> {
    this.uploads.delete(params.uploadId);
  }

  async listUploadedParts(params: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<ListPartsResult> {
    const state = this.uploads.get(params.uploadId);
    if (!state) {
      throw new Error('Unknown upload');
    }
    const parts: MultipartPart[] = Array.from(state.parts.entries()).map(
      ([partNumber, part]) => ({
        partNumber,
        etag: part.etag,
        size: part.size,
      }),
    );
    return { parts };
  }

  async recordUploadedPart(params: {
    bucket: string;
    key: string;
    uploadId: string;
    partNumber: number;
    etag: string;
    size: number;
    body: Buffer;
  }): Promise<void> {
    const state = this.uploads.get(params.uploadId);
    if (!state) {
      throw new Error('Unknown upload');
    }
    state.parts.set(params.partNumber, {
      etag: params.etag,
      size: params.size,
      body: Buffer.from(params.body),
    });
  }
}

describe('UploadSessionsService', () => {
  const repo = new InMemoryUploadSessionRepository();
  const storage = new InMemoryMultipartUploadStorage(5 * 1024 * 1024);
  const queue = new InMemoryProcessingQueue();
  const objectStorage = new InMemoryObjectStorage();
  const encryption = new LocalKmsEncryptionService();
  const processing = new DeterministicProcessingService(objectStorage, encryption);
  const reporter = new MonitoringReporter();
  const worker = new LocalProcessingWorker(queue, processing, repo, reporter);
  const service = new UploadSessionsService(
    repo,
    storage,
    queue,
    objectStorage,
  );

  beforeAll(async () => {
    await worker.start();
  });

  afterAll(async () => {
    await worker.stop();
  });

  it('initiates, completes, and processes an upload session', async () => {
    const initiation = await service.initiateUpload({
      fileName: 'demo-video.mp4',
      fileSize: 1024 * 1024 * 512,
      mimeType: 'video/mp4',
      uploadedBy: 'spec-user',
    });

    expect(initiation.sessionId).toBeDefined();
    expect(initiation.partSize).toBeGreaterThan(0);

    const presigned = await service.requestPartUploadUrl({
      sessionId: initiation.sessionId,
      partNumber: 1,
    });

    expect(presigned.url).toContain('partNumber=1');

    const partBuffers = [
      Buffer.from('part-1-data'),
      Buffer.from('part-2-data'),
    ];
    for (let index = 0; index < partBuffers.length; index += 1) {
      const partNumber = index + 1;
      const etag = randomUUID();
      await storage.recordUploadedPart({
        bucket: initiation.bucket,
        key: initiation.key,
        uploadId: initiation.uploadId,
        partNumber,
        etag,
        size: partBuffers[index].length,
        body: partBuffers[index],
      });
    }

    const recordedParts = await storage.listUploadedParts({
      bucket: initiation.bucket,
      key: initiation.key,
      uploadId: initiation.uploadId,
    });

    const parts: MultipartPart[] = recordedParts.parts
      .slice()
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((part) => ({
        partNumber: part.partNumber,
        etag: part.etag,
        size: part.size,
      }));

    const assembled = Buffer.concat(partBuffers);
    await objectStorage.putObject({
      bucket: initiation.bucket,
      key: initiation.key,
      body: assembled,
      contentType: 'video/mp4',
    });

    await service.completeUpload({
      sessionId: initiation.sessionId,
      parts,
    });

    await new Promise((resolve) => setTimeout(resolve, 50));

    const status = await service.getSessionStatus(initiation.sessionId);
    expect(status.status).toBe('READY');
    expect(status.uploadedBy).toBe('spec-user');
    expect(status.processingStage).toBe('COMPLETED');
    expect(status.processingProgressPercent).toBe(100);
    expect(status.processedLocation).toBeDefined();
    expect(status.processedContentType).toBe('video/mp4');
    expect(status.encryption?.encryptedDataKey).toBeDefined();
    expect(status.overlay?.location).toBeDefined();
    expect(status.overlay?.contentType).toBe('image/png');
    expect(status.overlay?.encryption.encryptedDataKey).toBeDefined();

    const processedAsset = await service.getEncryptedAsset({
      sessionId: initiation.sessionId,
      asset: 'processed',
    });
    expect(processedAsset.contentType).toBe(status.processedContentType);
    expect(processedAsset.contentType).toBe('video/mp4');
    expect(processedAsset.ciphertext).toBeDefined();
    const processedCiphertext = Buffer.from(
      processedAsset.ciphertext,
      'base64',
    );
    expect(processedCiphertext.length).toBe(assembled.length);

    const overlayAsset = await service.getEncryptedAsset({
      sessionId: initiation.sessionId,
      asset: 'overlay',
    });
    expect(overlayAsset.contentType).toBe('image/png');
    expect(Buffer.from(overlayAsset.ciphertext, 'base64').length).toBeGreaterThan(0);
  });
});