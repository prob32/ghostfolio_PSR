/**
 * Fork (prob32/ghostfolio_PSR): admin-only endpoints of the Factors tab under
 * /api/v1/pat/factors. The tab reads the view and the impact of a ticket;
 * Claude publishes the monthly factor model through the full API tools.
 */
import { HasPermission } from '@ghostfolio/api/decorators/has-permission.decorator';
import { HasPermissionGuard } from '@ghostfolio/api/guards/has-permission.guard';
import { DEFAULT_CURRENCY } from '@ghostfolio/common/config';
import type {
  PatFactorModelPayload,
  PatFactorModelsResponse
} from '@ghostfolio/common/pat/factors';
import { permissions } from '@ghostfolio/common/permissions';
import type { RequestWithUser } from '@ghostfolio/common/types';

import {
  BadRequestException,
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

import { isValidResearchKey } from '../research/research.helper';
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
  public async getModels(): Promise<PatFactorModelsResponse> {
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
    this.assertKey(key);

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
    this.assertKey(key);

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
    this.assertKey(key);

    const impact = await this.patFactorsService.getTicketImpact({
      key,
      baseCurrency:
        this.request.user.settings?.settings?.baseCurrency ?? DEFAULT_CURRENCY,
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

  /** A model and a ticket take a key of the same form as a note */
  private assertKey(key: string) {
    if (!isValidResearchKey(key)) {
      throw new BadRequestException(
        'The key has 1 to 64 letters, digits, dots, dashes or underscores and starts with a letter or a digit'
      );
    }
  }
}
