import { ProcessingReporter } from './processing-queue';
import { UploadSession } from '../uploads/entities/upload-session.entity';
import { ProcessingProgressUpdate } from './processing.types';

export class MonitoringReporter implements ProcessingReporter {
  constructor(private readonly logger: Console = console) {}

  async onStarted(session: UploadSession): Promise<void> {
    this.logger.info?.(
      `Processing started for session ${session.id} (${session.fileName})`,
    );
  }

  async onProgress(
    session: UploadSession,
    update: ProcessingProgressUpdate,
  ): Promise<void> {
    const parts: string[] = [
      `stage=${update.stage}`,
    ];
    if (typeof update.progressPercent === 'number') {
      parts.push(`progress=${update.progressPercent.toFixed(1)}%`);
    }
    if (update.message) {
      parts.push(`message="${update.message}"`);
    }
    this.logger.debug?.(
      `Processing progress for session ${session.id}: ${parts.join(' ')}`,
    );
  }

  async onCompleted(session: UploadSession): Promise<void> {
    this.logger.info?.(
      `Processing completed for session ${session.id} -> ${session.processedLocation}`,
    );
  }

  async onFailed(session: UploadSession, error: Error): Promise<void> {
    this.logger.error?.(
      `Processing failed for session ${session.id}: ${error.message}`,
    );
  }
}
