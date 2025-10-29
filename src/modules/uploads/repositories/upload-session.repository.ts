import { UploadSession } from '../entities/upload-session.entity';

export interface UploadSessionRepository {
  save(session: UploadSession): Promise<UploadSession>;
  findById(id: string): Promise<UploadSession | undefined>;
  findByUploadId(uploadId: string): Promise<UploadSession | undefined>;
  listStalledSessions?(olderThan: Date): Promise<UploadSession[]>;
}

export const UPLOAD_SESSION_REPOSITORY = Symbol('UPLOAD_SESSION_REPOSITORY');
