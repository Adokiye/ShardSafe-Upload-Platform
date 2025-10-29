import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { EncryptionArtifacts, EncryptionService } from './encryption.service';

const DEFAULT_MASTER_KEY = 'local-master-key-placeholder-32bytes-long!!';

export class LocalKmsEncryptionService implements EncryptionService {
  constructor(private readonly masterKey = DEFAULT_MASTER_KEY) {
    if (Buffer.byteLength(this.masterKey) < 32) {
      throw new Error('Master key must be at least 32 bytes long');
    }
  }

  async encryptStream(params: {
    input: NodeJS.ReadableStream;
    onChunk: (chunk: Buffer) => Promise<void> | void;
  }): Promise<EncryptionArtifacts> {
    const dataKey = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', dataKey, iv, {
      authTagLength: 16,
    });

    await new Promise<void>((resolve, reject) => {
      params.input
        .on('data', async (chunk: Buffer) => {
          try {
            const encrypted = cipher.update(chunk);
            if (encrypted.length > 0) {
              await params.onChunk(encrypted);
            }
          } catch (error) {
            reject(error);
          }
        })
        .on('end', async () => {
          try {
            const finalChunk = cipher.final();
            if (finalChunk.length > 0) {
              await params.onChunk(finalChunk);
            }
            resolve();
          } catch (error) {
            reject(error);
          }
        })
        .on('error', reject);
    });

    const authTag = cipher.getAuthTag();
    const artifacts = this.wrapDataKey({ dataKey, iv, authTag });
    return artifacts;
  }

  async encryptBuffer(params: { data: Buffer }): Promise<{
    ciphertext: Buffer;
    artifacts: EncryptionArtifacts;
  }> {
    const dataKey = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', dataKey, iv, {
      authTagLength: 16,
    });
    const ciphertext = Buffer.concat([
      cipher.update(params.data),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    const artifacts = this.wrapDataKey({ dataKey, iv, authTag });
    return { ciphertext, artifacts };
  }

  decryptBuffer(params: {
    ciphertext: Buffer;
    encryptedDataKey: string;
    iv: string;
    authTag: string;
  }): Buffer {
    const dataKey = this.unwrapDataKey(params.encryptedDataKey);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      dataKey,
      Buffer.from(params.iv, 'base64'),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(Buffer.from(params.authTag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(params.ciphertext),
      decipher.final(),
    ]);
    return plaintext;
  }

  private wrapDataKey(params: {
    dataKey: Buffer;
    iv: Buffer;
    authTag: Buffer;
  }): EncryptionArtifacts {
    const kmsKeyId = 'local-dev-key';
    const wrapper = createCipheriv(
      'aes-256-gcm',
      Buffer.from(this.masterKey.slice(0, 32)),
      Buffer.alloc(12, 0),
    );
    const encryptedDataKey = Buffer.concat([
      wrapper.update(params.dataKey),
      wrapper.final(),
    ]);
    const wrapperAuthTag = wrapper.getAuthTag();
    return {
      encryptedDataKey: Buffer.concat([encryptedDataKey, wrapperAuthTag]).toString(
        'base64',
      ),
      kmsKeyId,
      iv: params.iv.toString('base64'),
      authTag: params.authTag.toString('base64'),
    };
  }

  private unwrapDataKey(encrypted: string): Buffer {
    const payload = Buffer.from(encrypted, 'base64');
    const ciphertext = payload.slice(0, payload.length - 16);
    const authTag = payload.slice(payload.length - 16);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(this.masterKey.slice(0, 32)),
      Buffer.alloc(12, 0),
    );
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }
}
