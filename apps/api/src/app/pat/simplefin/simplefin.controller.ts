/**
 * Fork (prob32/ghostfolio_PSR): admin-only endpoints of the SimpleFIN
 * connector under /api/v1/pat/simplefin.
 */
import { HasPermission } from '@ghostfolio/api/decorators/has-permission.decorator';
import { HasPermissionGuard } from '@ghostfolio/api/guards/has-permission.guard';
import { permissions } from '@ghostfolio/common/permissions';

import {
  Body,
  Controller,
  Get,
  HttpException,
  Post,
  UseGuards
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { IsBoolean, IsOptional } from 'class-validator';
import { StatusCodes } from 'http-status-codes';

import { SimplefinSyncService } from './simplefin-sync.service';

export class SimplefinSyncDto {
  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;
}

@Controller('pat/simplefin')
export class SimplefinController {
  public constructor(
    private readonly simplefinSyncService: SimplefinSyncService
  ) {}

  @Get('status')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getStatus() {
    return this.simplefinSyncService.getStatus();
  }

  /**
   * Runs a sync now. It is a dry run unless dryRun is false and the connector
   * is not configured as a dry run.
   */
  @HasPermission(permissions.accessAdminControl)
  @Post('sync')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async sync(@Body() { dryRun = true }: SimplefinSyncDto) {
    try {
      return await this.simplefinSyncService.sync({
        dryRun,
        trigger: 'manual'
      });
    } catch (error) {
      throw new HttpException(
        (error as Error)?.message ?? 'SimpleFIN sync failed',
        StatusCodes.CONFLICT
      );
    }
  }
}
