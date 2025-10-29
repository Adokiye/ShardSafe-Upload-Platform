import { Module } from '@nestjs/common';
import { UploadSessionsController } from './upload-sessions.controller';
import { UploadSessionsService } from './upload-sessions.service';
import { MULTIPART_UPLOAD_STORAGE } from '../storage/s3-multipart.storage';
import { PersistenceModule } from '../persistence/persistence.module';
import { ProcessingModule } from '../processing/processing.module';
import { S3MultipartUploadStorage } from '../storage/s3-client-multipart-upload.storage';

@Module({
  imports: [PersistenceModule, ProcessingModule],
  controllers: [UploadSessionsController],
  providers: [
    UploadSessionsService,
    {
      provide: MULTIPART_UPLOAD_STORAGE,
      useClass: S3MultipartUploadStorage,
    },
  ],
  exports: [
    UploadSessionsService,
  ],
})
export class UploadSessionsModule {}
