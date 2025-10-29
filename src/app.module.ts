import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UploadSessionsModule } from './modules/uploads/upload-sessions.module';
import { ProcessingModule } from './modules/processing/processing.module';
import { PersistenceModule } from './modules/persistence/persistence.module';

@Module({
  imports: [PersistenceModule, ProcessingModule, UploadSessionsModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
