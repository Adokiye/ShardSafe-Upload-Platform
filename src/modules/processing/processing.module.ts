import { Inject, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  PROCESSING_QUEUE,
  PROCESSING_SERVICE,
  PROCESSING_WORKER,
  ProcessingService,
} from './processing-queue';
import { InMemoryProcessingQueue } from './in-memory-processing-queue';
import { DeterministicProcessingService } from './deterministic-processing.service';
import { ENCRYPTION_SERVICE } from '../security/encryption.service';
import { LocalKmsEncryptionService } from '../security/local-kms-encryption.service';
import { LocalProcessingWorker } from './local-processing-worker';
import {
  UPLOAD_SESSION_REPOSITORY,
  UploadSessionRepository,
} from '../uploads/repositories/upload-session.repository';
import { MonitoringReporter } from './monitoring-reporter';
import { PersistenceModule } from '../persistence/persistence.module';
import { ObjectStorage, OBJECT_STORAGE } from '../storage/object-storage';
import { S3ObjectStorage } from '../storage/s3-object-storage';
import { AwsMediaConvertProcessingService } from './aws-mediaconvert-processing.service';
import { Logger } from '@nestjs/common';

@Module({
  imports: [PersistenceModule],
  providers: [
    {
      provide: PROCESSING_QUEUE,
      useClass: InMemoryProcessingQueue,
    },
    {
      provide: OBJECT_STORAGE,
      useClass: S3ObjectStorage,
    },
    {
      provide: ENCRYPTION_SERVICE,
      useClass: LocalKmsEncryptionService,
    },
    {
      provide: PROCESSING_SERVICE,
      useFactory: (
        objectStorage: ObjectStorage,
        encryption: LocalKmsEncryptionService,
      ) => {
        const logger = new Logger('ProcessingModule');
        const mediaConvertPreferred =
          process.env.USE_MEDIACONVERT === 'true' ||
          !!process.env.MEDIACONVERT_ROLE_ARN;
        // if (mediaConvertPreferred) {
        try {
          return new AwsMediaConvertProcessingService(
            objectStorage,
            encryption,
          );
        } catch (error) {
          logger.warn(
            `Falling back to deterministic processor: ${
              (error as Error).message
            }`,
          );
        }
        // }
      //  return new DeterministicProcessingService(objectStorage, encryption);
      },
      inject: [OBJECT_STORAGE, ENCRYPTION_SERVICE],
    },
    MonitoringReporter,
    {
      provide: PROCESSING_WORKER,
      useFactory: (
        queue: InMemoryProcessingQueue,
        service: ProcessingService,
        repository: UploadSessionRepository,
        reporter: MonitoringReporter,
      ) => new LocalProcessingWorker(queue, service, repository, reporter),
      inject: [
        PROCESSING_QUEUE,
        PROCESSING_SERVICE,
        UPLOAD_SESSION_REPOSITORY,
        MonitoringReporter,
      ],
    },
  ],
  exports: [
    PROCESSING_QUEUE,
    PROCESSING_SERVICE,
    PROCESSING_WORKER,
    OBJECT_STORAGE,
  ],
})
export class ProcessingModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(PROCESSING_WORKER)
    private readonly worker: LocalProcessingWorker,
  ) {}

  async onModuleInit() {
    await this.worker.start();
  }

  async onModuleDestroy() {
    await this.worker.stop();
  }
}
