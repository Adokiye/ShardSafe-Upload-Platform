import { UploadSession } from '../entities/upload-session.entity';
import { UploadSessionRepository } from './upload-session.repository';

export class InMemoryUploadSessionRepository
  implements UploadSessionRepository
{
  private readonly sessions = new Map<string, UploadSession>();
  private readonly byUploadId = new Map<string, string>();

  async save(session: UploadSession): Promise<UploadSession> {
    this.sessions.set(session.id, session);
    this.byUploadId.set(session.uploadId, session.id);
    return session;
  }

  async findById(id: string): Promise<UploadSession | undefined> {
    return this.sessions.get(id);
  }

  async findByUploadId(uploadId: string): Promise<UploadSession | undefined> {
    const id = this.byUploadId.get(uploadId);
    return id ? this.sessions.get(id) : undefined;
  }

  async listStalledSessions(olderThan: Date): Promise<UploadSession[]> {
    const sessions: UploadSession[] = [];
    for (const session of this.sessions.values()) {
      if (session.updatedAt < olderThan) {
        sessions.push(session);
      }
    }
    return sessions;
  }
}
