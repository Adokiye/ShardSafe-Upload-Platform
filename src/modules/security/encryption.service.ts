export interface EncryptionArtifacts {
  encryptedDataKey: string;
  kmsKeyId: string;
  iv: string;
  authTag: string;
}

export interface EncryptionService {
  encryptStream(params: {
    input: NodeJS.ReadableStream;
    onChunk: (chunk: Buffer) => Promise<void> | void;
  }): Promise<EncryptionArtifacts>;

  encryptBuffer(params: { data: Buffer }): Promise<{
    ciphertext: Buffer;
    artifacts: EncryptionArtifacts;
  }>;
}

export const ENCRYPTION_SERVICE = Symbol('ENCRYPTION_SERVICE');
