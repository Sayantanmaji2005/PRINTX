import * as fs from 'fs';
import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  Param,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { AgentService, AgentHeartbeatDto } from './agent.service';
import { Public } from '../common/decorators/public.decorator';

@Controller('agent')
export class AgentController {
  constructor(private readonly agentService: AgentService) {}

  @Public()
  @Post('heartbeat')
  async heartbeat(@Body() dto: AgentHeartbeatDto) {
    if (!dto.shopSlug) {
      throw new BadRequestException('shopSlug is required');
    }
    const result = await this.agentService.handleHeartbeat(dto);
    return {
      message: 'Agent heartbeat processed',
      data: result,
    };
  }

  @Public()
  @Get('jobs')
  async getPendingJobs(@Query('shopSlug') shopSlug: string) {
    if (!shopSlug) {
      throw new BadRequestException('shopSlug is required');
    }
    const jobs = await this.agentService.getPendingJobs(shopSlug);
    return {
      message: 'Pending jobs retrieved',
      data: jobs,
    };
  }

  @Public()
  @Get('jobs/:orderNumber/prepared')
  async getPreparedJobFile(
    @Param('orderNumber') orderNumber: string,
    @Query('pass') pass: string,
    @Res() res: Response,
  ) {
    const duplexPass = pass === 'front' || pass === 'back' ? pass : undefined;
    const file = await this.agentService.getPreparedOrderFile(orderNumber, duplexPass);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.send(file.buffer);
  }

  @Public()
  @Get('tools/sumatrapdf')
  async downloadSumatraPdf(@Res() res: Response) {
    const exePath = this.agentService.getSumatraPdfPath();
    const stat = fs.statSync(exePath);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="SumatraPDF.exe"');
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(exePath).pipe(res);
  }

  @Public()
  @Post('jobs/status')
  async updateJobStatus(
    @Body()
    dto: {
      orderNumber: string;
      jobId?: string;
      status: 'PRINTING' | 'PRINTED' | 'FAILED';
      printerName?: string;
      errorMessage?: string;
    },
  ) {
    if (!dto.orderNumber || !dto.status) {
      throw new BadRequestException('orderNumber and status are required');
    }
    const result = await this.agentService.updateJobStatus(dto);
    return {
      message: 'Job status updated',
      data: result,
    };
  }
}
