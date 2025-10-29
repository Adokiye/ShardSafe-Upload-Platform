import { Global, Module } from '@nestjs/common';
import { UPLOAD_SESSION_REPOSITORY } from '../uploads/repositories/upload-session.repository';
import { InMemoryUploadSessionRepository } from '../uploads/repositories/in-memory-upload-session.repository';

@Global()
@Module({
  providers: [
    {
      provide: UPLOAD_SESSION_REPOSITORY,
      useClass: InMemoryUploadSessionRepository,
    },
  ],
  exports: [UPLOAD_SESSION_REPOSITORY],
})
export class PersistenceModule {}
