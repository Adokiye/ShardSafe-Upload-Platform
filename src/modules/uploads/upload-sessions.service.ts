import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  MultipartPart,
  MultipartUploadStorage,
  MULTIPART_UPLOAD_STORAGE,
} from '../storage/s3-multipart.storage';
import { UploadSession } from './entities/upload-session.entity';
import {
  UPLOAD_SESSION_REPOSITORY,
  UploadSessionRepository,
} from './repositories/upload-session.repository';
import {
  InitiateUploadDto,
  InitiateUploadResponse,
} from './dto/initiate-upload.dto';
import {
  RequestPartUrlDto,
  RequestPartUrlResponse,
} from './dto/request-part-url.dto';
import {
  CompleteUploadDto,
  SessionStatusResponse,
} from './dto/complete-upload.dto';
import {
  PROCESSING_QUEUE,
  ProcessingJobPayload,
  ProcessingQueue,
} from '../processing/processing-queue';
import { ObjectStorage, OBJECT_STORAGE } from '../storage/object-storage';

const DEFAULT_PART_SIZE = 10 * 1024 * 1024; // 10 MB

@Injectable()
export class UploadSessionsService {
  constructor(
    @Inject(UPLOAD_SESSION_REPOSITORY)
    private readonly sessionRepository: UploadSessionRepository,
    @Inject(MULTIPART_UPLOAD_STORAGE)
    private readonly storage: MultipartUploadStorage,
    @Inject(PROCESSING_QUEUE)
    private readonly processingQueue: ProcessingQueue,
    @Inject(OBJECT_STORAGE)
    private readonly objectStorage: ObjectStorage,
  ) {}

  async initiateUpload(
    dto: InitiateUploadDto,
  ): Promise<InitiateUploadResponse> {
    const uploadKey = this.buildObjectKey(dto.fileName);
    const bucket = process.env.SOURCE_BUCKET ?? 'uploads';
    const descriptor = await this.storage.createMultipartUpload({
      bucket,
      key: uploadKey,
      contentType: dto.mimeType,
      checksum: dto.checksum,
      metadata: {
        fileName: dto.fileName,
        mimeType: dto.mimeType,
        fileSize: dto.fileSize.toString(),
        uploadedBy: dto.uploadedBy,
      },
    });
    const session = new UploadSession({
      key: uploadKey,
      bucket,
      mimeType: dto.mimeType,
      fileName: dto.fileName,
      fileSize: dto.fileSize,
      partSize: descriptor.partSize || DEFAULT_PART_SIZE,
      uploadId: descriptor.uploadId,
      uploadedBy: dto.uploadedBy,
    });
    await this.sessionRepository.save(session);
    return {
      sessionId: session.id,
      uploadId: session.uploadId,
      bucket: session.bucket,
      key: session.key,
      partSize: session.partSize,
      uploadedBy: session.uploadedBy,
    };
  }

  async requestPartUploadUrl(
    dto: RequestPartUrlDto,
  ): Promise<RequestPartUrlResponse> {
    const session = await this.requireSession(dto.sessionId);
    session.markUploading();
    await this.sessionRepository.save(session);
    const presigned = await this.storage.generatePresignedPartUrl({
      bucket: session.bucket,
      key: session.key,
      uploadId: session.uploadId,
      partNumber: dto.partNumber,
      expiresInSeconds: 3600,
    });
    return presigned;
  }

  async completeUpload(dto: CompleteUploadDto): Promise<SessionStatusResponse> {
    const session = await this.requireSession(dto.sessionId);
    dto.parts.forEach((part) => {
      session.addPart({
        partNumber: part.partNumber,
        etag: part.etag,
        size: part.size,
        uploadedAt: new Date(),
      });
    });
    const completion = await this.storage.completeMultipartUpload({
      bucket: session.bucket,
      key: session.key,
      uploadId: session.uploadId,
      parts: dto.parts,
    });
    session.markCompleted({
      location: completion.location,
      etag: completion.etag,
    });
    await this.sessionRepository.save(session);
    await this.processingQueue.enqueue(this.buildProcessingJob(session));
    return this.toStatusResponse(session);
  }

  async getSessionStatus(sessionId: string): Promise<SessionStatusResponse> {
    const session = await this.requireSession(sessionId);
    return this.toStatusResponse(session);
  }

  async getEncryptedAsset(params: {
    sessionId: string;
    asset: 'processed' | 'overlay';
  }): Promise<{
    contentType: string;
    ciphertext: string;
    encryption: {
      encryptedDataKey: string;
      kmsKeyId: string;
      iv: string;
      authTag: string;
    };
  }> {
    const session = await this.requireSession(params.sessionId);
    const asset = this.extractAsset(session, params.asset);
    const { bucket, key } = this.parseS3Location(asset.location);
    const object = await this.objectStorage.getObject({ bucket, key });
    const ciphertext = object.body;
    return {
      contentType: asset.contentType,
      ciphertext: ciphertext.toString('base64'),
      encryption: asset.encryption,
    };
  }

  async syncUploadedParts(sessionId: string): Promise<SessionStatusResponse> {
    const session = await this.requireSession(sessionId);
    const list = await this.storage.listUploadedParts({
      bucket: session.bucket,
      key: session.key,
      uploadId: session.uploadId,
    });
    list.parts.forEach((part) => {
      session.addPart({
        partNumber: part.partNumber,
        etag: part.etag,
        size: part.size,
        uploadedAt: new Date(),
      });
    });
    await this.sessionRepository.save(session);
    return this.toStatusResponse(session);
  }

  private buildObjectKey(fileName: string): string {
    const safeFileName = fileName.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    const prefix = new Date().toISOString().slice(0, 10);
    return `${prefix}/${randomUUID()}-${safeFileName}`;
  }

  private async requireSession(sessionId: string): Promise<UploadSession> {
    const session = await this.sessionRepository.findById(sessionId);
    if (!session) {
      throw new Error(`Upload session ${sessionId} not found`);
    }
    return session;
  }

  private buildProcessingJob(session: UploadSession): ProcessingJobPayload {
    return {
      sessionId: session.id,
      sourceBucket: session.bucket,
      sourceKey: session.key,
      mimeType: session.mimeType,
      uploadId: session.uploadId,
      uploadedBy: session.uploadedBy,
      sourceLocation: session.sourceLocation,
      sourceEtag: session.sourceEtag,
    };
  }

  private toStatusResponse(session: UploadSession): SessionStatusResponse {
    return {
      sessionId: session.id,
      uploadId: session.uploadId,
      status: session.status,
      uploadedBy: session.uploadedBy,
      parts: session.parts.map((part) => ({
        partNumber: part.partNumber,
        etag: part.etag,
        size: part.size,
      })),
      processingStage: session.processingStage,
      processingMessage: session.processingMessage,
      processingProgressPercent: session.processingProgressPercent,
      processingBytesTotal: session.processingBytesTotal,
      processingBytesProcessed: session.processingBytesProcessed,
      processingStartedAt: session.processingStartedAt?.toISOString(),
      processingUpdatedAt: session.processingUpdatedAt?.toISOString(),
      processingMetadata: session.processingMetadata,
      processedLocation: session.processedLocation,
      processedContentType: session.processedContentType,
      encryption:
        session.encryptedDataKey &&
        session.kmsKeyId &&
        session.iv &&
        session.authTag
          ? {
              encryptedDataKey: session.encryptedDataKey,
              kmsKeyId: session.kmsKeyId,
              iv: session.iv,
              authTag: session.authTag,
            }
          : undefined,
      overlay:
        session.overlayLocation &&
        session.overlayContentType &&
        session.overlayEncryptedDataKey &&
        session.overlayKmsKeyId &&
        session.overlayIv &&
        session.overlayAuthTag
          ? {
              location: session.overlayLocation,
              contentType: session.overlayContentType,
              encryption: {
                encryptedDataKey: session.overlayEncryptedDataKey,
                kmsKeyId: session.overlayKmsKeyId,
                iv: session.overlayIv,
                authTag: session.overlayAuthTag,
              },
            }
          : undefined,
    };
  }

  private extractAsset(
    session: UploadSession,
    asset: 'processed' | 'overlay',
  ): {
    location: string;
    contentType: string;
    encryption: {
      encryptedDataKey: string;
      kmsKeyId: string;
      iv: string;
      authTag: string;
    };
  } {
    if (asset === 'processed') {
      if (
        !session.processedLocation ||
        !session.processedContentType ||
        !session.encryptedDataKey ||
        !session.kmsKeyId ||
        !session.iv ||
        !session.authTag
      ) {
        throw new Error('Processed asset is not available');
      }
      return {
        location: session.processedLocation,
        contentType: session.processedContentType,
        encryption: {
          encryptedDataKey: session.encryptedDataKey,
          kmsKeyId: session.kmsKeyId,
          iv: session.iv,
          authTag: session.authTag,
        },
      };
    }

    if (
      !session.overlayLocation ||
      !session.overlayContentType ||
      !session.overlayEncryptedDataKey ||
      !session.overlayKmsKeyId ||
      !session.overlayIv ||
      !session.overlayAuthTag
    ) {
      throw new Error('Overlay asset is not available');
    }
    return {
      location: session.overlayLocation,
      contentType: session.overlayContentType,
      encryption: {
        encryptedDataKey: session.overlayEncryptedDataKey,
        kmsKeyId: session.overlayKmsKeyId,
        iv: session.overlayIv,
        authTag: session.overlayAuthTag,
      },
    };
  }

  private parseS3Location(location: string): { bucket: string; key: string } {
    if (location.startsWith('s3://')) {
      const withoutScheme = location.slice('s3://'.length);
      const [bucket, ...keyParts] = withoutScheme.split('/');
      if (!bucket || keyParts.length === 0) {
        throw new Error(`Invalid S3 location: ${location}`);
      }
      return {
        bucket,
        key: keyParts.join('/'),
      };
    }
    throw new Error(`Unsupported asset location: ${location}`);
  }
}