import { EventEmitter } from 'events';
import {
  PROCESSING_QUEUE,
  ProcessingJobPayload,
  ProcessingQueue,
} from './processing-queue';

export class InMemoryProcessingQueue
  extends EventEmitter
  implements ProcessingQueue
{
  async enqueue(job: ProcessingJobPayload): Promise<void> {
    setImmediate(() => {
      this.emit('job', job);
    });
  }
}
