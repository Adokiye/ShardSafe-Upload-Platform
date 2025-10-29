import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  ListPartsResult,
  MultipartPart,
  MultipartUploadDescriptor,
  MultipartUploadStorage,
} from './s3-multipart.storage';

type AwsSdkModule = typeof import('@aws-sdk/client-s3');
type AwsPresignerModule = typeof import('@aws-sdk/s3-request-presigner');

export interface S3MultipartUploadStorageOptions {
  client?: any;
  clientConfig?: Record<string, unknown>;
  partSize?: number;
  presignedUrlExpiresInSeconds?: number;
}

export const S3_MULTIPART_UPLOAD_OPTIONS = 'S3_MULTIPART_UPLOAD_OPTIONS';

function parsePositiveInteger(value?: string): number | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function normalizeEtag(etag?: string | null): string {
  if (!etag) {
    return '';
  }
  return etag.replace(/(^"|"$)/g, '');
}

@Injectable()
export class S3MultipartUploadStorage implements MultipartUploadStorage {
  private readonly partSize: number;
  private readonly presignedUrlExpiresInSeconds: number;
  private readonly clientCache = new Map<string, any>();
  private readonly bucketRegions = new Map<string, string>();
  private readonly logger = new Logger(S3MultipartUploadStorage.name);

  constructor(
    @Optional()
    @Inject(S3_MULTIPART_UPLOAD_OPTIONS)
    private readonly options?: S3MultipartUploadStorageOptions,
  ) {
    this.partSize =
      options?.partSize ??
      parsePositiveInteger(process.env.S3_MULTIPART_PART_SIZE) ??
      8 * 1024 * 1024;

    this.presignedUrlExpiresInSeconds =
      options?.presignedUrlExpiresInSeconds ??
      parsePositiveInteger(process.env.S3_MULTIPART_URL_TTL_SECONDS) ??
      3600;
  }

  private async loadAwsSdk(): Promise<AwsSdkModule> {
    return await import('@aws-sdk/client-s3');
  }

  private async loadPresigner(): Promise<AwsPresignerModule> {
    return await import('@aws-sdk/s3-request-presigner');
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

    if (existingClient && typeof existingClient.destroy === 'function') {
      try {
        existingClient.destroy();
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

  private async getClient(bucket: string): Promise<any> {
    if (this.options?.client) {
      return this.options.client;
    }

    const cachedClient = this.clientCache.get(bucket);
    if (cachedClient) {
      return cachedClient;
    }

    const sdk = await this.loadAwsSdk();
    const region = this.bucketRegions.get(bucket) ?? this.resolveInitialRegion();
    this.bucketRegions.set(bucket, region);
    this.logger.log(
      `Creating S3 client for bucket "${bucket}" targeting region "${region}"`,
    );
    const client = new sdk.S3Client({
      ...(this.options?.clientConfig ?? {}),
      region,
    });
    this.clientCache.set(bucket, client);
    return client;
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
    commandFactory: (sdk: AwsSdkModule) => unknown,
  ): Promise<TResponse> {
    const sdk = await this.loadAwsSdk();
    const client = await this.getClient(bucket);

    try {
      return (await client.send(commandFactory(sdk))) as TResponse;
    } catch (error) {
      if (this.shouldRetryPermanentRedirect(error)) {
        const redirectRegion = this.extractBucketRegion(error);
        if (redirectRegion) {
          this.logger.warn(
            `Received redirect for bucket "${bucket}". Recreating S3 client in region "${redirectRegion}" and retrying request.`,
          );
          await this.recreateClient(bucket, redirectRegion);
          const retryClient = await this.getClient(bucket);
          return (await retryClient.send(commandFactory(sdk))) as TResponse;
        }
      }

      throw error;
    }
  }

  async createMultipartUpload(params: {
    bucket: string;
    key: string;
    contentType: string;
    checksum?: string | undefined;
    metadata?: Record<string, string> | undefined;
  }): Promise<MultipartUploadDescriptor> {
    this.logger.log(
      `Initiating multipart upload for s3://${params.bucket}/${params.key}`,
    );
    const response = await this.sendWithRegionRedirectHandling<any>(
      params.bucket,
      (sdk) =>
        new sdk.CreateMultipartUploadCommand({
          Bucket: params.bucket,
          Key: params.key,
          ContentType: params.contentType,
          ChecksumSHA256: params.checksum,
          Metadata: params.metadata,
        }),
    );
    if (!response.UploadId) {
      throw new Error('S3 did not return an upload id');
    }
    return {
      uploadId: response.UploadId,
      key: params.key,
      bucket: params.bucket,
      partSize: this.partSize,
    };
  }

  async generatePresignedPartUrl(params: {
    bucket: string;
    key: string;
    uploadId: string;
    partNumber: number;
    expiresInSeconds?: number | undefined;
  }): Promise<{ url: string; headers?: Record<string, string> }> {
    const sdk = await this.loadAwsSdk();
    const { getSignedUrl } = await this.loadPresigner();
    const client = await this.getClient(params.bucket);
    this.logger.log(
      `Generating presigned URL for part ${params.partNumber} of upload ${params.uploadId} in s3://${params.bucket}/${params.key}`,
    );
    const command = new sdk.UploadPartCommand({
      Bucket: params.bucket,
      Key: params.key,
      UploadId: params.uploadId,
      PartNumber: params.partNumber,
    });
    const url = await getSignedUrl(client, command, {
      expiresIn:
        params.expiresInSeconds ?? this.presignedUrlExpiresInSeconds,
    });
    return { url };
  }

  async completeMultipartUpload(params: {
    bucket: string;
    key: string;
    uploadId: string;
    parts: MultipartPart[];
  }): Promise<{ location: string; etag: string }> {
    this.logger.log(
      `Completing multipart upload ${params.uploadId} for s3://${params.bucket}/${params.key}`,
    );
    const response = await this.sendWithRegionRedirectHandling<any>(
      params.bucket,
      (sdk) =>
        new sdk.CompleteMultipartUploadCommand({
          Bucket: params.bucket,
          Key: params.key,
          UploadId: params.uploadId,
          MultipartUpload: {
            Parts: params.parts.map((part) => ({
              ETag: part.etag,
              PartNumber: part.partNumber,
            })),
          },
        }),
    );
    return {
      location:
        response.Location ?? `s3://${params.bucket}/${params.key}`,
      etag: normalizeEtag(response.ETag),
    };
  }

  async abortMultipartUpload(params: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<void> {
    this.logger.warn(
      `Aborting multipart upload ${params.uploadId} for s3://${params.bucket}/${params.key}`,
    );
    await this.sendWithRegionRedirectHandling<void>(
      params.bucket,
      (sdk) =>
        new sdk.AbortMultipartUploadCommand({
          Bucket: params.bucket,
          Key: params.key,
          UploadId: params.uploadId,
        }),
    );
  }

  async listUploadedParts(params: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<ListPartsResult> {
    this.logger.log(
      `Listing uploaded parts for upload ${params.uploadId} in s3://${params.bucket}/${params.key}`,
    );
    const response = await this.sendWithRegionRedirectHandling<any>(
      params.bucket,
      (sdk) =>
        new sdk.ListPartsCommand({
          Bucket: params.bucket,
          Key: params.key,
          UploadId: params.uploadId,
        }),
    );
    const parts: MultipartPart[] = (response.Parts ?? []).map((part) => ({
      partNumber: part.PartNumber ?? 0,
      etag: normalizeEtag(part.ETag),
      size: part.Size ?? 0,
    }));
    return { parts };
  }
}
