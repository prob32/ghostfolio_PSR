/**
 * Fork (prob32/ghostfolio_PSR): admin-only endpoints of the fund look-through
 * under /api/v1/pat/fund-look-through.
 */
import { HasPermission } from '@ghostfolio/api/decorators/has-permission.decorator';
import { HasPermissionGuard } from '@ghostfolio/api/guards/has-permission.guard';
import { permissions } from '@ghostfolio/common/permissions';

import {
  Controller,
  Get,
  HttpException,
  Post,
  UseGuards
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { StatusCodes } from 'http-status-codes';

import { FundLookThroughService } from './fund-look-through.service';

@Controller('pat/fund-look-through')
export class FundLookThroughController {
  public constructor(
    private readonly fundLookThroughService: FundLookThroughService
  ) {}

  @Get('status')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getStatus() {
    return this.fundLookThroughService.getStatus();
  }

  /** Reads the latest filings of the held funds now */
  @HasPermission(permissions.accessAdminControl)
  @Post('refresh')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async refresh() {
    try {
      return await this.fundLookThroughService.refresh();
    } catch (error) {
      throw new HttpException(
        (error as Error)?.message ?? 'Fund look-through failed',
        StatusCodes.CONFLICT
      );
    }
  }
}
