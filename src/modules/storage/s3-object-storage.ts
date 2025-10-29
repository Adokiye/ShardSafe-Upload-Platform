import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ObjectPutResult, ObjectStorage } from './object-storage';

interface S3ClientConfig {
  region?: string;
  [key: string]: unknown;
}

interface PutObjectCommandInput {
  Bucket: string;
  Key: string;
  Body: Buffer;
  ContentType: string;
  Metadata?: Record<string, string>;
  ChecksumSHA256?: string;
}

interface GetObjectCommandInput {
  Bucket: string;
  Key: string;
}

interface DeleteObjectCommandInput {
  Bucket: string;
  Key: string;
}

interface S3ClientLike {
  send<T>(command: T): Promise<any>;
}

type S3ClientConstructor = new (config: S3ClientConfig) => S3ClientLike;
type PutObjectCommandConstructor = new (
  input: PutObjectCommandInput,
) => unknown;
type GetObjectCommandConstructor = new (input: GetObjectCommandInput) => unknown;
type DeleteObjectCommandConstructor = new (
  input: DeleteObjectCommandInput,
) => unknown;

export interface S3ObjectStorageOptions {
  client?: any;
  clientConfig?: Record<string, unknown>;
  locationResolver?: (bucket: string, key: string) => string;
}

export const S3_OBJECT_STORAGE_OPTIONS = 'S3_OBJECT_STORAGE_OPTIONS';

interface AwsSdkModule {
  S3Client: S3ClientConstructor;
  PutObjectCommand: PutObjectCommandConstructor;
  GetObjectCommand: GetObjectCommandConstructor;
  DeleteObjectCommand: DeleteObjectCommandConstructor;
}

function normalizeEtag(etag?: string | null): string | undefined {
  if (!etag) {
    return undefined;
  }
  return etag.replace(/(^"|"$)/g, '');
}

@Injectable()
export class S3ObjectStorage implements ObjectStorage {
  private readonly clientCache = new Map<string, S3ClientLike>();
  private readonly bucketRegions = new Map<string, string>();
  private readonly logger = new Logger(S3ObjectStorage.name);

  constructor(
    @Optional()
    @Inject(S3_OBJECT_STORAGE_OPTIONS)
    private readonly options?: S3ObjectStorageOptions,
  ) {}

  private async loadAwsSdk(): Promise<AwsSdkModule> {
    return (await import('@aws-sdk/client-s3')) as unknown as AwsSdkModule;
  }

  private resolveInitialRegion(): string {
    return (
      (this.options?.clientConfig as { region?: string } | undefined)?.region ??
      process.env.AWS_REGION ??
      process.env.AWS_DEFAULT_REGION ??
      'us-east-1'
    );
  }

  private async recreateClient(bucket: string, region: string): Promise<void> {
    if (this.options?.client) {
      return;
    }

    const existingClient = this.clientCache.get(bucket);
    const previousRegion = this.bucketRegions.get(bucket);

    if (previousRegion === region && existingClient) {
      return;
    }

    if (existingClient && typeof (existingClient as any).destroy === 'function') {
      try {
        (existingClient as any).destroy();
      } catch (error) {
        this.logger.warn(
          `Failed to destroy previous S3 client during region switch for bucket "${bucket}": ${(
            error as Error
          ).message}`,
        );
      }
    }

    this.clientCache.delete(bucket);
    this.bucketRegions.set(bucket, region);
  }

  private async getClient(bucket: string): Promise<S3ClientLike> {
    if (this.options?.client) {
      return this.options.client as S3ClientLike;
    }

    const cachedClient = this.clientCache.get(bucket);
    if (cachedClient) {
      return cachedClient;
    }

    const { S3Client } = await this.loadAwsSdk();
    const region = this.bucketRegions.get(bucket) ?? this.resolveInitialRegion();
    this.bucketRegions.set(bucket, region);

    this.logger.log(
      `Creating S3 client for bucket "${bucket}" targeting region "${region}"`,
    );

    const client = new S3Client({
      ...(this.options?.clientConfig ?? {}),
      region,
    });

    this.clientCache.set(bucket, client);
    return client;
  }

  private resolveLocation(bucket: string, key: string): string {
    if (this.options?.locationResolver) {
      return this.options.locationResolver(bucket, key);
    }
    return `s3://${bucket}/${key}`;
  }

  private shouldRetryPermanentRedirect(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
      return false;
    }

    const err = error as {
      name?: string;
      Code?: string;
      $metadata?: { httpStatusCode?: number };
    };

    if (err.name === 'PermanentRedirect' || err.Code === 'PermanentRedirect') {
      return true;
    }

    return err.$metadata?.httpStatusCode === 301;
  }

  private extractBucketRegion(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null) {
      return undefined;
    }

    const err = error as {
      BucketRegion?: string;
      Region?: string;
      $metadata?: { httpHeaders?: Record<string, string> };
      $response?: { headers?: Record<string, string> };
    };

    return (
      err.BucketRegion ??
      err.Region ??
      err.$metadata?.httpHeaders?.['x-amz-bucket-region'] ??
      err.$response?.headers?.['x-amz-bucket-region']
    );
  }

  private async sendWithRegionRedirectHandling<TResponse>(
    bucket: string,
    commandFactory: () => unknown,
  ): Promise<TResponse> {
    const client = await this.getClient(bucket);

    try {
      return (await client.send(commandFactory())) as TResponse;
    } catch (error) {
      if (this.shouldRetryPermanentRedirect(error)) {
        const redirectRegion = this.extractBucketRegion(error);
        if (redirectRegion) {
          this.logger.warn(
            `Received redirect for bucket "${bucket}". Recreating S3 client in region "${redirectRegion}" and retrying request.`,
          );
          await this.recreateClient(bucket, redirectRegion);
          const retryClient = await this.getClient(bucket);
          return (await retryClient.send(commandFactory())) as TResponse;
        }
      }

      throw error;
    }
  }

  private isNotFound(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
      return false;
    }

    const err = error as {
      name?: string;
      Code?: string;
      $metadata?: { httpStatusCode?: number };
    };

    if (err.name === 'NoSuchKey' || err.Code === 'NoSuchKey') {
      return true;
    }

    return err.$metadata?.httpStatusCode === 404;
  }

  async deleteObject(params: { bucket: string; key: string }): Promise<void> {
    const { DeleteObjectCommand } = await this.loadAwsSdk();

    try {
      await this.sendWithRegionRedirectHandling(params.bucket, () =>
        new DeleteObjectCommand({
          Bucket: params.bucket,
          Key: params.key,
        }),
      );
    } catch (error) {
      if (this.isNotFound(error)) {
        this.logger.debug(
          `Delete skipped for s3://${params.bucket}/${params.key}; object not found`,
        );
        return;
      }

      this.logger.warn(
        `Failed to delete s3://${params.bucket}/${params.key}: ${(
          error as Error
        ).message}`,
      );
      throw error;
    }
  }

  async putObject(params: {
    bucket: string;
    key: string;
    body: Buffer;
    contentType: string;
    metadata?: Record<string, string>;
    checksum?: string;
  }): Promise<ObjectPutResult> {
    const { PutObjectCommand } = await this.loadAwsSdk();

    this.logger.log(
      `Uploading object to s3://${params.bucket}/${params.key} (size=${params.body.length})`,
    );

    const response = await this.sendWithRegionRedirectHandling<any>(params.bucket, () =>
      new PutObjectCommand({
        Bucket: params.bucket,
        Key: params.key,
        Body: params.body,
        ContentType: params.contentType,
        Metadata: params.metadata,
        ChecksumSHA256: params.checksum,
      }),
    );

    return {
      location: this.resolveLocation(params.bucket, params.key),
      etag: normalizeEtag(response.ETag),
    };
  }

  async getObject(params: {
    bucket: string;
    key: string;
  }): Promise<{
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }> {
    const { GetObjectCommand } = await this.loadAwsSdk();

    this.logger.log(
      `Fetching object from s3://${params.bucket}/${params.key}`,
    );

    const response = await this.sendWithRegionRedirectHandling<any>(params.bucket, () =>
      new GetObjectCommand({
        Bucket: params.bucket,
        Key: params.key,
      }),
    );

    const body = await this.consumeBody(response.Body);

    return {
      body,
      contentType: response.ContentType,
      metadata: response.Metadata,
    };
  }

  private async consumeBody(
    body: unknown,
  ): Promise<Buffer> {
    if (!body) {
      return Buffer.alloc(0);
    }

    if (Buffer.isBuffer(body)) {
      return body;
    }

    if (typeof body === 'string') {
      return Buffer.from(body);
    }

    if (body instanceof Uint8Array) {
      return Buffer.from(body);
    }

    if (typeof body === 'object' && typeof (body as any).transformToByteArray === 'function') {
      const array = await (body as any).transformToByteArray();
      return Buffer.from(array);
    }

    if (
      typeof body === 'object' &&
      body !== null &&
      Symbol.asyncIterator in (body as any)
    ) {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<unknown>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as any));
      }
      return Buffer.concat(chunks);
    }

    throw new Error('Unsupported S3 body type');
  }
}