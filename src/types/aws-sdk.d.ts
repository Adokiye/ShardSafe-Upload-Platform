declare module '@aws-sdk/client-s3' {
  export class S3Client {
    constructor(config?: Record<string, unknown>);
    send(command: unknown): Promise<any>;
  }

  export class CreateMultipartUploadCommand {
    constructor(input: Record<string, unknown>);
  }

  export class UploadPartCommand {
    constructor(input: Record<string, unknown>);
  }

  export class CompleteMultipartUploadCommand {
    constructor(input: Record<string, unknown>);
  }

  export class AbortMultipartUploadCommand {
    constructor(input: Record<string, unknown>);
  }

  export class ListPartsCommand {
    constructor(input: Record<string, unknown>);
  }
}

declare module '@aws-sdk/s3-request-presigner' {
  export function getSignedUrl(
    client: unknown,
    command: unknown,
    options?: Record<string, unknown>,
  ): Promise<string>;
}
