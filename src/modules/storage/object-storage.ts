export interface ObjectPutResult {
  location: string;
  etag?: string;
}

export interface ObjectStorage {
  putObject(params: {
    bucket: string;
    key: string;
    body: Buffer;
    contentType: string;
    metadata?: Record<string, string>;
  }): Promise<ObjectPutResult>;

  getObject(params: {
    bucket: string;
    key: string;
  }): Promise<{
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }>;

  deleteObject(params: { bucket: string; key: string }): Promise<void>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');