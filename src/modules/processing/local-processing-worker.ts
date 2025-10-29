import { EventEmitter } from 'events';
import {
  PROCESSING_REPORTER,
  PROCESSING_SERVICE,
  ProcessingJobPayload,
  ProcessingQueue,
  ProcessingReporter,
  ProcessingService,
  ProcessingWorker,
} from './processing-queue';
import { UploadSessionRepository } from '../uploads/repositories/upload-session.repository';
import {
  ProcessingContext,
  ProcessingProgressUpdate,
  ProcessingStage,
} from './processing.types';

export class LocalProcessingWorker implements ProcessingWorker {
  private listener?: (job: ProcessingJobPayload) => Promise<void>;

  constructor(
    private readonly queue: ProcessingQueue & EventEmitter,
    private readonly processingService: ProcessingService,
    private readonly sessionRepository: UploadSessionRepository,
    private readonly reporter?: ProcessingReporter,
  ) {}

  async start(): Promise<void> {
    this.listener = async (job: ProcessingJobPayload) => {
      const session = await this.sessionRepository.findById(job.sessionId);
      if (!session) {
        return;
      }
      try {
        session.markProcessing();
        session.updateProcessingProgress({
          stage: ProcessingStage.QUEUED,
          message: 'Waiting for available processing slot',
          progressPercent: 0,
        });
        await this.sessionRepository.save(session);
        await this.reporter?.onStarted?.(session);

        const context: ProcessingContext = {
          updateProgress: async (update: ProcessingProgressUpdate) => {
            session.updateProcessingProgress(update);
            await this.sessionRepository.save(session);
            await this.reporter?.onProgress?.(session, update);
          },
        };

        const result = await this.processingService.process(job, context);
        session.markReady(result);
        await this.sessionRepository.save(session);
        await this.reporter?.onCompleted?.(session);
      } catch (error) {
        session.markFailed();
        session.updateProcessingProgress({
          stage: ProcessingStage.FAILED,
          message: (error as Error).message,
        });
        await this.sessionRepository.save(session);
        await this.reporter?.onFailed?.(session, error as Error);
      }
    };
    this.queue.on('job', this.listener);
  }

  async stop(): Promise<void> {
    if (this.listener) {
      this.queue.off('job', this.listener);
      this.listener = undefined;
    }
  }
}
