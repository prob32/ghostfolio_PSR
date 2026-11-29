/**
 * Fork (prob32/ghostfolio_PSR): admin-only endpoints of the trade tickets
 * under /api/v1/pat/tickets. The full API tools refuse decision and placed
 * (see PAT_DECISION_ROUTES in pat-api.helper.ts), hence Claude can propose
 * and withdraw a ticket, and only Pat can decide it, in the app.
 */
import { HasPermission } from '@ghostfolio/api/decorators/has-permission.decorator';
import { HasPermissionGuard } from '@ghostfolio/api/guards/has-permission.guard';
import { permissions } from '@ghostfolio/common/permissions';
import type { RequestWithUser } from '@ghostfolio/common/types';

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  UseGuards
} from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { StatusCodes } from 'http-status-codes';

import { isValidResearchKey } from './research.helper';
import {
  DecidePatTradeTicketDto,
  PatTradeTicketNoteDto,
  UpsertPatTradeTicketDto
} from './ticket.dto';
import { PatTicketService } from './ticket.service';

@Controller('pat/tickets')
export class PatTicketController {
  public constructor(
    private readonly patTicketService: PatTicketService,
    @Inject(REQUEST) private readonly request: RequestWithUser
  ) {}

  @Get()
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getTickets() {
    return this.patTicketService.getTickets(this.request.user.id);
  }

  @Get(':key')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getTicket(@Param('key') key: string) {
    return this.patTicketService.getTicket({
      key: this.getKey(key),
      userId: this.request.user.id
    });
  }

  /** Publishes the ticket as PROPOSED, or replaces it while it is PROPOSED */
  @HasPermission(permissions.accessAdminControl)
  @Put(':key')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async upsertTicket(
    @Body() data: UpsertPatTradeTicketDto,
    @Param('key') key: string
  ) {
    return this.patTicketService.upsertTicket({
      data,
      key: this.getKey(key),
      userId: this.request.user.id
    });
  }

  /** Pat approves or rejects the ticket. Refused by the full API tools. */
  @HasPermission(permissions.accessAdminControl)
  @HttpCode(StatusCodes.OK)
  @Post(':key/decision')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async decide(
    @Body() data: DecidePatTradeTicketDto,
    @Param('key') key: string
  ) {
    return this.patTicketService.decide({
      data,
      key: this.getKey(key),
      userId: this.request.user.id
    });
  }

  /** Pat placed the orders at the broker. Refused by the full API tools. */
  @HasPermission(permissions.accessAdminControl)
  @HttpCode(StatusCodes.OK)
  @Post(':key/placed')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async markPlaced(
    @Body() data: PatTradeTicketNoteDto,
    @Param('key') key: string
  ) {
    return this.patTicketService.markPlaced({
      data,
      key: this.getKey(key),
      userId: this.request.user.id
    });
  }

  @HasPermission(permissions.accessAdminControl)
  @HttpCode(StatusCodes.OK)
  @Post(':key/withdraw')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async withdraw(
    @Body() data: PatTradeTicketNoteDto,
    @Param('key') key: string
  ) {
    return this.patTicketService.withdraw({
      data,
      key: this.getKey(key),
      userId: this.request.user.id
    });
  }

  private getKey(key: string) {
    if (!isValidResearchKey(key)) {
      throw new BadRequestException(
        'The key has 1 to 64 letters, digits, dots, dashes or underscores and starts with a letter or a digit'
      );
    }

    return key;
  }
}
