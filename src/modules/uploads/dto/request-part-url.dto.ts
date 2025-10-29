export interface RequestPartUrlDto {
  sessionId: string;
  partNumber: number;
}

export interface RequestPartUrlResponse {
  url: string;
  headers?: Record<string, string>;
}
