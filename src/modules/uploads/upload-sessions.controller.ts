import {
  Body,
  Controller,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import { UploadSessionsService } from './upload-sessions.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { RequestPartUrlDto } from './dto/request-part-url.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';

@Controller('uploads/sessions')
export class UploadSessionsController {
  constructor(private readonly sessions: UploadSessionsService) {}

  @Post()
  initiate(@Body() body: InitiateUploadDto) {
    if(!body.uploadedBy){
      body.uploadedBy = 'simon'
    }
    this.validateInitiate(body);
    return this.sessions.initiateUpload(body);
  }

  @Post(':id/parts')
  requestPart(@Param('id') id: string, @Body() body: { partNumber: number }) {
    this.validatePart(body);
    return this.sessions.requestPartUploadUrl({
      sessionId: id,
      partNumber: body.partNumber,
    });
  }

  @Post(':id/complete')
  complete(@Param('id') id: string, @Body() body: CompleteUploadDto) {
    if (!body.parts || !Array.isArray(body.parts) || body.parts.length === 0) {
      throw new Error('parts are required to complete the upload');
    }
    return this.sessions.completeUpload({
      sessionId: id,
      parts: body.parts,
    });
  }

  @Get(':id')
  status(@Param('id') id: string) {
    return this.sessions.getSessionStatus(id);
  }

  @Get(':id/assets/:asset')
  asset(@Param('id') id: string, @Param('asset') asset: string) {
    if (asset !== 'processed' && asset !== 'overlay') {
      throw new Error('Unsupported asset type');
    }
    return this.sessions.getEncryptedAsset({
      sessionId: id,
      asset: asset === 'processed' ? 'processed' : 'overlay',
    });
  }

  @Post(':id/sync')
  sync(@Param('id') id: string) {
    return this.sessions.syncUploadedParts(id);
  }

  private validateInitiate(body: InitiateUploadDto) {
    if (!body.fileName || typeof body.fileName !== 'string') {
      throw new Error('fileName is required');
    }
    if (!body.mimeType || typeof body.mimeType !== 'string') {
      throw new Error('mimeType is required');
    }
    if (typeof body.fileSize !== 'number' || body.fileSize <= 0) {
      throw new Error('fileSize must be a positive number');
    }
    if (!body.uploadedBy || typeof body.uploadedBy !== 'string') {
      throw new Error('uploadedBy is required');
    }
  }

  private validatePart(body: { partNumber: number }) {
    if (typeof body.partNumber !== 'number' || body.partNumber < 1) {
      throw new Error('partNumber must be greater than 0');
    }
  }
}
