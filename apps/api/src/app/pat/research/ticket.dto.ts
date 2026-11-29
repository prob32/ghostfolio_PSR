/**
 * Fork (prob32/ghostfolio_PSR): bodies of the routes of the trade tickets
 * under /api/v1/pat/tickets. The rules which span several fields (e.g. ALL
 * only for SELL) are checked by getTicketProblems() in ticket.helper.ts.
 */
import { SYMBOL_MAXIMUM_LENGTH } from '@ghostfolio/common/config';
import {
  PAT_RESEARCH_KEY_PATTERN,
  PAT_RESEARCH_LABEL_MAXIMUM_LENGTH,
  PAT_RESEARCH_SUMMARY_MAXIMUM_LENGTH,
  PAT_RESEARCH_TITLE_MAXIMUM_LENGTH,
  PAT_RESEARCH_URL_MAXIMUM_LENGTH,
  PAT_TICKET_ACTIONS,
  PAT_TICKET_CITATIONS_MAXIMUM_COUNT,
  PAT_TICKET_EXECUTION_NOTES_MAXIMUM_LENGTH,
  PAT_TICKET_LEGS_MAXIMUM_COUNT,
  PAT_TICKET_NOTE_MAXIMUM_LENGTH,
  PAT_TICKET_ORDER_TYPES,
  PAT_TICKET_REASONING_MAXIMUM_LENGTH,
  PAT_TICKET_SIZING_TYPES,
  PAT_TICKET_TIMES_IN_FORCE
} from '@ghostfolio/common/pat/research';
import type {
  PatTicketAction,
  PatTicketOrderType,
  PatTicketSizingType,
  PatTicketTimeInForce
} from '@ghostfolio/common/pat/research';
import { DataSource } from '@ghostfolio/prisma/enums';

import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsEnum,
  IsHexadecimal,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  Length,
  Matches,
  MaxLength,
  ValidateNested
} from 'class-validator';

export class PatTicketSizingDto {
  @IsIn(PAT_TICKET_SIZING_TYPES)
  type: PatTicketSizingType;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @IsOptional()
  @IsPositive()
  value?: number;
}

export class PatTicketLegDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(64)
  accountId: string;

  @IsIn(PAT_TICKET_ACTIONS)
  action: PatTicketAction;

  @IsEnum(DataSource)
  dataSource: DataSource;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @IsOptional()
  @IsPositive()
  limitPrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(PAT_TICKET_NOTE_MAXIMUM_LENGTH)
  note?: string;

  @IsIn(PAT_TICKET_ORDER_TYPES)
  orderType: PatTicketOrderType;

  @IsDefined()
  @IsObject()
  @Type(() => {
    return PatTicketSizingDto;
  })
  @ValidateNested()
  sizing: PatTicketSizingDto;

  @IsNotEmpty()
  @IsString()
  @MaxLength(SYMBOL_MAXIMUM_LENGTH)
  symbol: string;

  @IsIn(PAT_TICKET_TIMES_IN_FORCE)
  timeInForce: PatTicketTimeInForce;
}

export class PatTicketCitationDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_RESEARCH_LABEL_MAXIMUM_LENGTH)
  label: string;

  /** Key of a research note of the library, e.g. CP-001 */
  @IsOptional()
  @Matches(PAT_RESEARCH_KEY_PATTERN)
  noteKey?: string;

  @IsOptional()
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false
  })
  @MaxLength(PAT_RESEARCH_URL_MAXIMUM_LENGTH)
  url?: string;
}

export class UpsertPatTradeTicketDto {
  @ArrayMaxSize(PAT_TICKET_CITATIONS_MAXIMUM_COUNT)
  @ArrayMinSize(1)
  @IsArray()
  @Type(() => {
    return PatTicketCitationDto;
  })
  @ValidateNested({ each: true })
  citations: PatTicketCitationDto[];

  /** Markdown: timing, order of the legs, wash sales, lots */
  @IsOptional()
  @IsString()
  @MaxLength(PAT_TICKET_EXECUTION_NOTES_MAXIMUM_LENGTH)
  executionNotes?: string;

  @ArrayMaxSize(PAT_TICKET_LEGS_MAXIMUM_COUNT)
  @ArrayMinSize(1)
  @IsArray()
  @Type(() => {
    return PatTicketLegDto;
  })
  @ValidateNested({ each: true })
  legs: PatTicketLegDto[];

  /** Markdown: the strategy reasoning */
  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_TICKET_REASONING_MAXIMUM_LENGTH)
  reasoning: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_RESEARCH_SUMMARY_MAXIMUM_LENGTH)
  summary: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_RESEARCH_TITLE_MAXIMUM_LENGTH)
  title: string;
}

export class DecidePatTradeTicketDto {
  @IsIn(['APPROVED', 'REJECTED'])
  decision: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @IsString()
  @MaxLength(PAT_TICKET_NOTE_MAXIMUM_LENGTH)
  note?: string;

  /** Hash of the content which Pat read, so that a newer revision fails */
  @IsHexadecimal()
  @Length(64, 64)
  sha256: string;
}

/** Body of placed and of withdraw */
export class PatTradeTicketNoteDto {
  @IsOptional()
  @IsString()
  @MaxLength(PAT_TICKET_NOTE_MAXIMUM_LENGTH)
  note?: string;
}
