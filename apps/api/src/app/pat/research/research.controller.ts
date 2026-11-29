/**
 * Fork (prob32/ghostfolio_PSR): admin-only endpoints of the research notes
 * under /api/v1/pat/research, which the Research tab reads and Claude writes
 * through the full API tools.
 */
import { HasPermission } from '@ghostfolio/api/decorators/has-permission.decorator';
import { HasPermissionGuard } from '@ghostfolio/api/guards/has-permission.guard';
import { permissions } from '@ghostfolio/common/permissions';
import type { RequestWithUser } from '@ghostfolio/common/types';

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  Inject,
  Param,
  ParseIntPipe,
  Put,
  UseGuards
} from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { getReasonPhrase, StatusCodes } from 'http-status-codes';

import { UpsertPatResearchNoteDto } from './research.dto';
import { isValidResearchKey } from './research.helper';
import { PatResearchService } from './research.service';

@Controller('pat/research')
export class PatResearchController {
  public constructor(
    private readonly patResearchService: PatResearchService,
    @Inject(REQUEST) private readonly request: RequestWithUser
  ) {}

  @Get()
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getNotes() {
    return this.patResearchService.getNotes(this.request.user.id);
  }

  @Get(':key')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getNote(@Param('key') key: string) {
    this.assertKey(key);

    const note = await this.patResearchService.getNote({
      key,
      userId: this.request.user.id
    });

    if (!note) {
      throw new HttpException(
        getReasonPhrase(StatusCodes.NOT_FOUND),
        StatusCodes.NOT_FOUND
      );
    }

    return note;
  }

  /** Gives the note as it was at the revision, also after a delete */
  @Get(':key/revisions/:revision')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async getNoteRevision(
    @Param('key') key: string,
    @Param('revision', ParseIntPipe) revision: number
  ) {
    this.assertKey(key);

    const noteRevision = await this.patResearchService.getNoteRevision({
      key,
      revision,
      userId: this.request.user.id
    });

    if (!noteRevision) {
      throw new HttpException(
        getReasonPhrase(StatusCodes.NOT_FOUND),
        StatusCodes.NOT_FOUND
      );
    }

    return noteRevision;
  }

  /** Publishes the note, or replaces its content */
  @HasPermission(permissions.accessAdminControl)
  @Put(':key')
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async upsertNote(
    @Body() data: UpsertPatResearchNoteDto,
    @Param('key') key: string
  ) {
    this.assertKey(key);

    return this.patResearchService.upsertNote({
      data,
      key,
      userId: this.request.user.id
    });
  }

  @Delete(':key')
  @HasPermission(permissions.accessAdminControl)
  @UseGuards(AuthGuard('jwt'), HasPermissionGuard)
  public async deleteNote(@Param('key') key: string) {
    this.assertKey(key);

    const hasDeleted = await this.patResearchService.deleteNote({
      key,
      userId: this.request.user.id
    });

    if (!hasDeleted) {
      throw new HttpException(
        getReasonPhrase(StatusCodes.NOT_FOUND),
        StatusCodes.NOT_FOUND
      );
    }

    return { deleted: true, key };
  }

  private assertKey(key: string) {
    if (!isValidResearchKey(key)) {
      throw new HttpException(
        'The key has 1 to 64 letters, digits, dots, dashes or underscores and starts with a letter or a digit',
        StatusCodes.BAD_REQUEST
      );
    }
  }
}
