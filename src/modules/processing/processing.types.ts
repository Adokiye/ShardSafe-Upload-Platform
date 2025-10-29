export enum ProcessingStage {
  QUEUED = 'QUEUED',
  PREPARING = 'PREPARING',
  DOWNLOADING_SOURCE = 'DOWNLOADING_SOURCE',
  SUBMITTING_JOB = 'SUBMITTING_JOB',
  TRANSCODING = 'TRANSCODING',
  RETRIEVING_OUTPUT = 'RETRIEVING_OUTPUT',
  ENCRYPTING_OUTPUT = 'ENCRYPTING_OUTPUT',
  UPLOADING_OUTPUT = 'UPLOADING_OUTPUT',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export interface ProcessingProgressUpdate {
  stage: ProcessingStage;
  message?: string;
  progressPercent?: number;
  bytesTotal?: number;
  bytesProcessed?: number;
  metadata?: Record<string, string>;
}

export interface ProcessingContext {
  updateProgress(update: ProcessingProgressUpdate): Promise<void>;
}
