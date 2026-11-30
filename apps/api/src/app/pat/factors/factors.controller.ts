/**
 * Fork (prob32/ghostfolio_PSR): admin-only endpoints of the Factors tab under
 * /api/v1/pat/factors. The tab reads the view and the impact of a ticket;
 * Claude publishes the monthly factor model through the full API tools.
 */
import { HasPermission } from '@ghostfolio/api/decorators/has-permission.decorator';
import { HasPermissionGuard } from '@ghostfolio/api/guards/has-permission.guard';
import {
  PAT_FACTOR_MODEL_KEY_PATTERN,
  PatFactorModelPayload
} from '@ghostfolio/common/pat/factors';
import { PAT_RESEARCH_KEY_PATTERN } from '@ghostfolio/common/pat/research';
import { permissions } from '@ghostfolio/common/permissions';
import type { RequestWithUser } from '@ghostfolio/common/types';

import {
  Body,
  Controller,
  Get,
  HttpException,
  Inject,
  Param,
  Put,
  UseGuards
} from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { getReasonPhrase, StatusCodes } from 'http-status-codes';

import { UpsertPatFactorModelDto } from './factors.dto';
import { getFactorModelProblems } from './factors.helper';
import { PatFactorsService } from './factors.service';

@Controller('pat/factors')
export class PatFactorsController {
  public constructor(
    private readonly patFactorsService: PatFactorsService,
    @Inject(REQUEST) private readonly request: RequestWithUser
  ) {}

  /** The leans, the risk and the guardrails of the live holdings */
  @Get()
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getView() {
    return this.patFactorsService.getView({ userId: this.request.user.id });
  }

  @Get('models')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getModels() {
    return {
      models: await this.patFactorsService.getModels({
        userId: this.request.user.id
      })
    };
  }

  @Get('models/:key')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getModel(@Param('key') key: string) {
    this.assertKey(key, PAT_FACTOR_MODEL_KEY_PATTERN);

    const model = await this.patFactorsService.getModel({
      key,
      userId: this.request.user.id
    });

    if (!model) {
      throw new HttpException(
        getReasonPhrase(StatusCodes.NOT_FOUND),
        StatusCodes.NOT_FOUND
      );
    }

    return model;
  }

  /** Publishes the model, or replaces its content */
  @HasPermission(permissions.accessAdminControl)
  @Put('models/:key')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async upsertModel(
    @Body() data: UpsertPatFactorModelDto,
    @Param('key') key: string
  ) {
    this.assertKey(key, PAT_FACTOR_MODEL_KEY_PATTERN);

    const problems = getFactorModelProblems(data as PatFactorModelPayload);

    if (problems.length > 0) {
      throw new HttpException(
        { error: getReasonPhrase(StatusCodes.BAD_REQUEST), message: problems },
        StatusCodes.BAD_REQUEST
      );
    }

    return this.patFactorsService.upsertModel({
      data,
      key,
      userId: this.request.user.id
    });
  }

  /** The portfolio before and after the legs of a trade ticket */
  @Get('tickets/:key')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getTicketImpact(@Param('key') key: string) {
    this.assertKey(key, PAT_RESEARCH_KEY_PATTERN);

    const impact = await this.patFactorsService.getTicketImpact({
      key,
      userId: this.request.user.id
    });

    if (!impact) {
      throw new HttpException(
        getReasonPhrase(StatusCodes.NOT_FOUND),
        StatusCodes.NOT_FOUND
      );
    }

    return impact;
  }

  private assertKey(key: string, pattern: RegExp) {
    if (!pattern.test(key)) {
      throw new HttpException(
        getReasonPhrase(StatusCodes.BAD_REQUEST),
        StatusCodes.BAD_REQUEST
      );
    }
  }
}
