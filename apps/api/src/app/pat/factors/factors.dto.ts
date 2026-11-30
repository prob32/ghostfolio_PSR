/**
 * Fork (prob32/ghostfolio_PSR): body of PUT /api/v1/pat/factors/models/:key,
 * which publishes the factor scores of a month. The checks which span
 * fields (unique symbols, the size of the covariance) are in
 * getFactorModelProblems, which the controller runs.
 */
import { SYMBOL_MAXIMUM_LENGTH } from '@ghostfolio/common/config';
import {
  PAT_FACTOR_BENCHMARK_SECTORS_MAXIMUM_COUNT,
  PAT_FACTOR_BLOCKS,
  PAT_FACTOR_CASH_LIKE_SYMBOLS_MAXIMUM_COUNT,
  PAT_FACTOR_CATEGORY_MAXIMUM_LENGTH,
  PAT_FACTOR_FREQUENCIES,
  PAT_FACTOR_GROUP_SYMBOLS_MAXIMUM_COUNT,
  PAT_FACTOR_GUARDRAILS_MAXIMUM_COUNT,
  PAT_FACTOR_LABEL_MAXIMUM_LENGTH,
  PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE,
  PAT_FACTOR_METHOD_MAXIMUM_LENGTH,
  PAT_FACTOR_NAME_MAXIMUM_LENGTH,
  PAT_FACTOR_REGIONS,
  PAT_FACTOR_SCORES_MAXIMUM_COUNT,
  PAT_FACTOR_SOURCE_MAXIMUM_LENGTH,
  PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE,
  PAT_GUARDRAIL_COMPARISONS,
  PAT_GUARDRAIL_ID_PATTERN,
  PAT_GUARDRAIL_METRICS
} from '@ghostfolio/common/pat/factors';
import type {
  PatFactorBlock,
  PatFactorFrequency,
  PatFactorRegion,
  PatGuardrailComparison,
  PatGuardrailMetric
} from '@ghostfolio/common/pat/factors';
import { DataSource } from '@ghostfolio/prisma/enums';

import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested
} from 'class-validator';

/** Covariance of n symbols: n (n + 1) / 2 values */
const COVARIANCE_VALUES_MAXIMUM_COUNT =
  (PAT_FACTOR_SCORES_MAXIMUM_COUNT * (PAT_FACTOR_SCORES_MAXIMUM_COUNT + 1)) / 2;

const FINITE = { allowInfinity: false, allowNaN: false };

export class PatFactorLoadingsDto {
  @IsNumber(FINITE)
  @Max(PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  cma: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  hml: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  mkt: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  rmw: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE)
  smb: number;
}

export class PatFactorTStatsDto {
  @IsNumber(FINITE)
  @Max(PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  cma: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  hml: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  mkt: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  rmw: number;

  @IsNumber(FINITE)
  @Max(PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  @Min(-PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE)
  smb: number;
}

export class PatFactorScoreDto {
  @IsOptional()
  @IsString()
  @MaxLength(PAT_FACTOR_CATEGORY_MAXIMUM_LENGTH)
  category?: string;

  @IsEnum(DataSource)
  dataSource: DataSource;

  /** As a fraction, e.g. 0.0023 for 0.23% */
  @IsNumber(FINITE)
  @IsOptional()
  @Max(0.05)
  @Min(0)
  expenseRatio?: number | null;

  @IsIn(PAT_FACTOR_FREQUENCIES)
  frequency: PatFactorFrequency;

  @Type(() => {
    return PatFactorLoadingsDto;
  })
  @ValidateNested()
  loadings: PatFactorLoadingsDto;

  @IsOptional()
  @IsString()
  @MaxLength(PAT_FACTOR_NAME_MAXIMUM_LENGTH)
  name?: string;

  @IsInt()
  @Max(100000)
  @Min(6)
  periods: number;

  @IsNumber(FINITE)
  @IsOptional()
  @Max(1)
  @Min(0)
  proxyShare?: number;

  @IsNumber(FINITE)
  @Max(1)
  @Min(0)
  r2: number;

  @IsIn(PAT_FACTOR_REGIONS)
  region: PatFactorRegion;

  @IsNotEmpty()
  @IsString()
  @MaxLength(SYMBOL_MAXIMUM_LENGTH)
  symbol: string;

  @Type(() => {
    return PatFactorTStatsDto;
  })
  @ValidateNested()
  tStats: PatFactorTStatsDto;
}

export class PatFactorCovarianceDto {
  @ArrayMaxSize(COVARIANCE_VALUES_MAXIMUM_COUNT)
  @ArrayMinSize(1)
  @IsArray()
  @IsNumber(FINITE, { each: true })
  lowerTriangle: number[];

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_FACTOR_METHOD_MAXIMUM_LENGTH)
  method: string;

  @ArrayMaxSize(PAT_FACTOR_SCORES_MAXIMUM_COUNT)
  @ArrayMinSize(1)
  @IsArray()
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  @MaxLength(SYMBOL_MAXIMUM_LENGTH, { each: true })
  symbols: string[];
}

export class PatFactorBenchmarkSectorDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_FACTOR_LABEL_MAXIMUM_LENGTH)
  name: string;

  @IsNumber(FINITE)
  @Max(1)
  @Min(0)
  weight: number;
}

export class PatFactorBenchmarkDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_FACTOR_LABEL_MAXIMUM_LENGTH)
  label: string;

  @ArrayMaxSize(PAT_FACTOR_BENCHMARK_SECTORS_MAXIMUM_COUNT)
  @ArrayMinSize(1)
  @IsArray()
  @Type(() => {
    return PatFactorBenchmarkSectorDto;
  })
  @ValidateNested({ each: true })
  sectors: PatFactorBenchmarkSectorDto[];
}

export class PatGuardrailDto {
  @IsNumber(FINITE)
  @IsOptional()
  @Max(100)
  @Min(0)
  baseline?: number;

  @IsISO8601({ strict: true })
  @IsOptional()
  baselineDate?: string;

  @IsIn(PAT_GUARDRAIL_COMPARISONS)
  comparison: PatGuardrailComparison;

  @Matches(PAT_GUARDRAIL_ID_PATTERN)
  id: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_FACTOR_LABEL_MAXIMUM_LENGTH)
  label: string;

  @IsIn(PAT_GUARDRAIL_METRICS)
  metric: PatGuardrailMetric;

  @IsIn(PAT_FACTOR_BLOCKS)
  @IsOptional()
  scope?: PatFactorBlock;

  @IsOptional()
  @IsString()
  @MaxLength(PAT_FACTOR_LABEL_MAXIMUM_LENGTH)
  sector?: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_FACTOR_SOURCE_MAXIMUM_LENGTH)
  source: string;

  @ArrayMaxSize(PAT_FACTOR_GROUP_SYMBOLS_MAXIMUM_COUNT)
  @IsArray()
  @IsNotEmpty({ each: true })
  @IsOptional()
  @IsString({ each: true })
  @MaxLength(SYMBOL_MAXIMUM_LENGTH, { each: true })
  symbols?: string[];

  /** A share (0.1 is 10%), or for SECTOR_VS_BENCHMARK a ratio (0.5) */
  @IsNumber(FINITE)
  @Max(100)
  @Min(0)
  target: number;
}

export class UpsertPatFactorModelDto {
  @IsISO8601({ strict: true })
  asOf: string;

  @IsOptional()
  @Type(() => {
    return PatFactorBenchmarkDto;
  })
  @ValidateNested()
  benchmark?: PatFactorBenchmarkDto;

  @ArrayMaxSize(PAT_FACTOR_CASH_LIKE_SYMBOLS_MAXIMUM_COUNT)
  @IsArray()
  @IsNotEmpty({ each: true })
  @IsOptional()
  @IsString({ each: true })
  @MaxLength(SYMBOL_MAXIMUM_LENGTH, { each: true })
  cashLikeSymbols?: string[];

  @IsOptional()
  @Type(() => {
    return PatFactorCovarianceDto;
  })
  @ValidateNested()
  covariance?: PatFactorCovarianceDto;

  @IsISO8601({ strict: true })
  factorEnd: string;

  @IsISO8601({ strict: true })
  factorStart: string;

  @ArrayMaxSize(PAT_FACTOR_GUARDRAILS_MAXIMUM_COUNT)
  @IsArray()
  @IsOptional()
  @Type(() => {
    return PatGuardrailDto;
  })
  @ValidateNested({ each: true })
  guardrails?: PatGuardrailDto[];

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_FACTOR_METHOD_MAXIMUM_LENGTH)
  method: string;

  @ArrayMaxSize(PAT_FACTOR_SCORES_MAXIMUM_COUNT)
  @ArrayMinSize(1)
  @IsArray()
  @Type(() => {
    return PatFactorScoreDto;
  })
  @ValidateNested({ each: true })
  scores: PatFactorScoreDto[];

  @IsNotEmpty()
  @IsString()
  @MaxLength(PAT_FACTOR_SOURCE_MAXIMUM_LENGTH)
  source: string;
}
