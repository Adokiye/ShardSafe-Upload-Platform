import { randomUUID } from 'crypto';
import {
  ProcessingProgressUpdate,
  ProcessingStage,
} from '../../processing/processing.types';

export enum UploadSessionStatus {
  CREATED = 'CREATED',
  UPLOADING = 'UPLOADING',
  COMPLETED = 'COMPLETED',
  PROCESSING = 'PROCESSING',
  READY = 'READY',
  FAILED = 'FAILED',
}

export interface UploadPart {
  partNumber: number;
  etag: string;
  size: number;
  uploadedAt: Date;
}

export class UploadSession {
  readonly id: string;
  readonly key: string;
  readonly bucket: string;
  readonly mimeType: string;
  readonly fileName: string;
  readonly fileSize: number;
  readonly partSize: number;
  readonly uploadId: string;
  readonly uploadedBy: string;
  status: UploadSessionStatus;
  readonly createdAt: Date;
  updatedAt: Date;
  parts: UploadPart[] = [];
  sourceLocation?: string;
  sourceEtag?: string;
  processedLocation?: string;
  processedContentType?: string;
  encryptedDataKey?: string;
  kmsKeyId?: string;
  iv?: string;
  authTag?: string;
  overlayLocation?: string;
  overlayContentType?: string;
  overlayEncryptedDataKey?: string;
  overlayKmsKeyId?: string;
  overlayIv?: string;
  overlayAuthTag?: string;
  processingStage?: ProcessingStage;
  processingMessage?: string;
  processingProgressPercent?: number;
  processingBytesTotal?: number;
  processingBytesProcessed?: number;
  processingStartedAt?: Date;
  processingUpdatedAt?: Date;
  processingMetadata?: Record<string, string>;

  constructor(params: {
    id?: string;
    key: string;
    bucket: string;
    mimeType: string;
    fileName: string;
    fileSize: number;
    partSize: number;
    uploadId: string;
    uploadedBy: string;
    status?: UploadSessionStatus;
    createdAt?: Date;
    updatedAt?: Date;
  }) {
    this.id = params.id ?? randomUUID();
    this.key = params.key;
    this.bucket = params.bucket;
    this.mimeType = params.mimeType;
    this.fileName = params.fileName;
    this.fileSize = params.fileSize;
    this.partSize = params.partSize;
    this.uploadId = params.uploadId;
    this.uploadedBy = params.uploadedBy;
    this.status = params.status ?? UploadSessionStatus.CREATED;
    this.createdAt = params.createdAt ?? new Date();
    this.updatedAt = params.updatedAt ?? new Date();
  }

  markUploading() {
    if (this.status === UploadSessionStatus.CREATED) {
      this.status = UploadSessionStatus.UPLOADING;
      this.touch();
    }
  }

  addPart(part: UploadPart) {
    const existingIndex = this.parts.findIndex(
      (p) => p.partNumber === part.partNumber,
    );
    if (existingIndex !== -1) {
      this.parts.splice(existingIndex, 1, part);
    } else {
      this.parts.push(part);
    }
    this.touch();
  }

  getUploadedPartNumbers(): number[] {
    return this.parts.map((part) => part.partNumber).sort((a, b) => a - b);
  }

  markCompleted(source?: { location: string; etag?: string }) {
    this.status = UploadSessionStatus.COMPLETED;
    if (source) {
      this.sourceLocation = source.location;
      this.sourceEtag = source.etag;
    }
    this.touch();
  }

  markProcessing() {
    this.status = UploadSessionStatus.PROCESSING;
    if (!this.processingStartedAt) {
      this.processingStartedAt = new Date();
    }
    this.processingStage = ProcessingStage.QUEUED;
    this.processingProgressPercent = 0;
    this.processingMessage = undefined;
    this.processingBytesProcessed = undefined;
    this.processingBytesTotal = undefined;
    this.processingMetadata = undefined;
    this.touch();
  }

  markReady(params: {
    processedLocation: string;
    encryptedDataKey: string;
    kmsKeyId: string;
    iv: string;
    authTag: string;
    contentType: string;
    overlay?: {
      location: string;
      encryptedDataKey: string;
      kmsKeyId: string;
      iv: string;
      authTag: string;
      contentType: string;
    };
  }) {
    this.status = UploadSessionStatus.READY;
    this.processedLocation = params.processedLocation;
    this.processedContentType = params.contentType;
    this.encryptedDataKey = params.encryptedDataKey;
    this.kmsKeyId = params.kmsKeyId;
    this.iv = params.iv;
    this.authTag = params.authTag;
    if (params.overlay) {
      this.overlayLocation = params.overlay.location;
      this.overlayContentType = params.overlay.contentType;
      this.overlayEncryptedDataKey = params.overlay.encryptedDataKey;
      this.overlayKmsKeyId = params.overlay.kmsKeyId;
      this.overlayIv = params.overlay.iv;
      this.overlayAuthTag = params.overlay.authTag;
    } else {
      this.overlayLocation = undefined;
      this.overlayContentType = undefined;
      this.overlayEncryptedDataKey = undefined;
      this.overlayKmsKeyId = undefined;
      this.overlayIv = undefined;
      this.overlayAuthTag = undefined;
    }
    this.processingStage = ProcessingStage.COMPLETED;
    this.processingMessage = 'Processing completed';
    this.processingProgressPercent = 100;
    this.processingBytesProcessed = this.processingBytesTotal;
    this.processingUpdatedAt = new Date();
    this.touch();
  }

  markFailed() {
    this.status = UploadSessionStatus.FAILED;
    this.processingStage = ProcessingStage.FAILED;
    this.processingMessage = 'Processing failed';
    this.processingUpdatedAt = new Date();
    this.touch();
  }

  updateProcessingProgress(update: ProcessingProgressUpdate) {
    this.processingStage = update.stage;
    if (update.message !== undefined) {
      this.processingMessage = update.message;
    }
    if (typeof update.progressPercent === 'number') {
      const bounded = Math.max(0, Math.min(100, update.progressPercent));
      this.processingProgressPercent = bounded;
    }
    if (typeof update.bytesTotal === 'number') {
      this.processingBytesTotal = update.bytesTotal;
    }
    if (typeof update.bytesProcessed === 'number') {
      this.processingBytesProcessed = update.bytesProcessed;
    }
    if (update.metadata) {
      this.processingMetadata = {
        ...(this.processingMetadata ?? {}),
        ...update.metadata,
      };
    }
    if (!this.processingStartedAt) {
      this.processingStartedAt = new Date();
    }
    this.processingUpdatedAt = new Date();
    this.touch();
  }

  clearProcessingProgress() {
    this.processingStage = undefined;
    this.processingMessage = undefined;
    this.processingProgressPercent = undefined;
    this.processingBytesTotal = undefined;
    this.processingBytesProcessed = undefined;
    this.processingStartedAt = undefined;
    this.processingUpdatedAt = undefined;
    this.processingMetadata = undefined;
    this.touch();
  }

  private touch() {
    this.updatedAt = new Date();
  }
}
