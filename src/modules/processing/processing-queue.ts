import { UploadSession } from '../uploads/entities/upload-session.entity';
import {
  ProcessingContext,
  ProcessingProgressUpdate,
} from './processing.types';

export interface ProcessingJobPayload {
  sessionId: string;
  sourceBucket: string;
  sourceKey: string;
  mimeType: string;
  uploadId: string;
  uploadedBy: string;
  sourceLocation?: string;
  sourceEtag?: string;
}

export interface ProcessingQueue {
  enqueue(job: ProcessingJobPayload): Promise<void>;
}

export const PROCESSING_QUEUE = Symbol('PROCESSING_QUEUE');

export interface ProcessingWorker {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export const PROCESSING_WORKER = Symbol('PROCESSING_WORKER');

export interface ProcessingResult {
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
}

export interface ProcessingService {
  process(
    job: ProcessingJobPayload,
    context: ProcessingContext,
  ): Promise<ProcessingResult>;
}

export const PROCESSING_SERVICE = Symbol('PROCESSING_SERVICE');

export interface ProcessingReporter {
  onStarted?(session: UploadSession): Promise<void>;
  onProgress?(
    session: UploadSession,
    update: ProcessingProgressUpdate,
  ): Promise<void>;
  onCompleted?(session: UploadSession): Promise<void>;
  onFailed?(session: UploadSession, error: Error): Promise<void>;
}

export const PROCESSING_REPORTER = Symbol('PROCESSING_REPORTER');
