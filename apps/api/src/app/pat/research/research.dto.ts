/**
 * Fork (prob32/ghostfolio_PSR): body of PUT /api/v1/pat/research/:key, which
 * publishes a research note or replaces its content.
 */
import { SYMBOL_MAXIMUM_LENGTH } from '@ghostfolio/common/config';
import {
  PAT_RESEARCH_BODY_MAXIMUM_LENGTH,
  PAT_RESEARCH_HOLDINGS_MAXIMUM_COUNT,
  PAT_RESEARCH_KINDS,
  PAT_RESEARCH_LABEL_MAXIMUM_LENGTH,
  PAT_RESEARCH_LINKS_MAXIMUM_COUNT,
  PAT_RESEARCH_SOURCE_MAXIMUM_LENGTH,
  PAT_RESEARCH_STATUSES,
  PAT_RESEARCH_SUMMARY_MAXIMUM_LENGTH,
  PAT_RESEARCH_TITLE_MAXIMUM_LENGTH,
  PAT_RESEARCH_URL_MAXIMUM_LENGTH
} from '@ghostfolio/common/pat/research';
import type {
  PatResearchKind,
  PatResearchStatus
} from '@ghostfolio/common/pat/research';
import { DataSource } from '@ghostfolio/prisma/enums';

import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested
} from 'class-validator';

export class PatResearchHoldingDto {
  @IsEnum(DataSource)
  dataSource: DataSource;

  @IsNotEmpty()
  @IsString()
  @MaxLength(SYMBOL_MAXIMUM_LENGTH)
  symbol: string;
}

export class PatResearchLinkDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_RESEARCH_LABEL_MAXIMUM_LENGTH)
  label: string;

  /** http as well, for the files which the desktop serves on the tailnet */
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false
  })
  @MaxLength(PAT_RESEARCH_URL_MAXIMUM_LENGTH)
  url: string;
}

export class UpsertPatResearchNoteDto {
  /** Time of the ledger snapshot which the research is based on */
  @IsISO8601({ strict: true })
  @IsOptional()
  asOf?: string;

  /** Markdown */
  @IsString()
  @MaxLength(PAT_RESEARCH_BODY_MAXIMUM_LENGTH)
  body: string;

  @ArrayMaxSize(PAT_RESEARCH_HOLDINGS_MAXIMUM_COUNT)
  @IsArray()
  @IsOptional()
  @Type(() => {
    return PatResearchHoldingDto;
  })
  @ValidateNested({ each: true })
  holdings?: PatResearchHoldingDto[];

  @IsIn(PAT_RESEARCH_KINDS)
  kind: PatResearchKind;

  @ArrayMaxSize(PAT_RESEARCH_LINKS_MAXIMUM_COUNT)
  @IsArray()
  @IsOptional()
  @Type(() => {
    return PatResearchLinkDto;
  })
  @ValidateNested({ each: true })
  links?: PatResearchLinkDto[];

  /** Where the full research lives, e.g. the path of an evidence pack */
  @IsOptional()
  @IsString()
  @MaxLength(PAT_RESEARCH_SOURCE_MAXIMUM_LENGTH)
  source?: string;

  @IsIn(PAT_RESEARCH_STATUSES)
  @IsOptional()
  status?: PatResearchStatus;

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_RESEARCH_SUMMARY_MAXIMUM_LENGTH)
  summary: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_RESEARCH_TITLE_MAXIMUM_LENGTH)
  title: string;
}
