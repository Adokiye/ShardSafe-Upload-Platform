import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHello() {
    return {
      name: 'Resumable Media Upload Service',
      status: 'ok',
      description:
        'S3 multipart uploads with encrypted processing pipeline. See /uploads/sessions for API entry points.',
    };
  }
}
