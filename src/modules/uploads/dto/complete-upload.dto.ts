import { MultipartPart } from '../../storage/s3-multipart.storage';
import { ProcessingStage } from '../../processing/processing.types';

export interface CompleteUploadDto {
  sessionId: string;
  parts: MultipartPart[];
}

export interface SessionStatusResponse {
  sessionId: string;
  uploadId: string;
  status: string;
  uploadedBy: string;
  parts: MultipartPart[];
  processingStage?: ProcessingStage;
  processingMessage?: string;
  processingProgressPercent?: number;
  processingBytesTotal?: number;
  processingBytesProcessed?: number;
  processingStartedAt?: string;
  processingUpdatedAt?: string;
  processingMetadata?: Record<string, string>;
  processedLocation?: string;
  processedContentType?: string;
  encryption?: {
    encryptedDataKey: string;
    kmsKeyId: string;
    iv: string;
    authTag: string;
  };
  overlay?: {
    location: string;
    contentType: string;
    encryption: {
      encryptedDataKey: string;
      kmsKeyId: string;
      iv: string;
      authTag: string;
    };
  };
}
