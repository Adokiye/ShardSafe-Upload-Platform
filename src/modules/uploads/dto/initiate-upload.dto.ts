export interface InitiateUploadDto {
  fileName: string;
  fileSize: number;
  mimeType: string;
  checksum?: string;
  uploadedBy: string;
}

export interface InitiateUploadResponse {
  sessionId: string;
  uploadId: string;
  bucket: string;
  key: string;
  partSize: number;
  uploadedBy: string;
}
