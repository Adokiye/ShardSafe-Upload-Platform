export interface MultipartUploadDescriptor {
  uploadId: string;
  key: string;
  bucket: string;
  partSize: number;
}

export interface MultipartPart {
  partNumber: number;
  etag: string;
  size: number;
}

export interface ListPartsResult {
  parts: MultipartPart[];
}

export interface MultipartUploadStorage {
  createMultipartUpload(params: {
    bucket: string;
    key: string;
    contentType: string;
    checksum?: string;
    metadata?: Record<string, string>;
  }): Promise<MultipartUploadDescriptor>;

  generatePresignedPartUrl(params: {
    bucket: string;
    key: string;
    uploadId: string;
    partNumber: number;
    expiresInSeconds?: number;
  }): Promise<{ url: string; headers?: Record<string, string> }>;

  completeMultipartUpload(params: {
    bucket: string;
    key: string;
    uploadId: string;
    parts: MultipartPart[];
  }): Promise<{ location: string; etag: string }>;

  abortMultipartUpload(params: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<void>;

  listUploadedParts(params: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<ListPartsResult>;
}

export const MULTIPART_UPLOAD_STORAGE = Symbol('MULTIPART_UPLOAD_STORAGE');
