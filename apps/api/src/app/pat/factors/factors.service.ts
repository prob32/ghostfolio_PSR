/**
 * Fork (prob32/ghostfolio_PSR): the Factors tab. It keeps the factor models
 * which Claude publishes once a month and joins the one in force with the
 * live holdings of Ghostfolio on every request, so the charts follow each
 * trade and price. A ticket's impact applies its legs to the same holdings.
 */
import { PortfolioService } from '@ghostfolio/api/app/portfolio/portfolio.service';
import { DataProviderService } from '@ghostfolio/api/services/data-provider/data-provider.service';
import { ExchangeRateDataService } from '@ghostfolio/api/services/exchange-rate-data/exchange-rate-data.service';
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import { SymbolProfileService } from '@ghostfolio/api/services/symbol-profile/symbol-profile.service';
import { getAssetProfileIdentifier } from '@ghostfolio/common/helper';
import type { Filter } from '@ghostfolio/common/interfaces';
import type {
  PatFactorHoldingBlock,
  PatFactorModel,
  PatFactorModelPayload,
  PatFactorModelSummary,
  PatFactorModelUpsertResponse,
  PatFactorView,
  PatTicketImpact
} from '@ghostfolio/common/pat/factors';
import type { PatTicketLeg } from '@ghostfolio/common/pat/research';

import { Inject, Injectable } from '@nestjs/common';
import { Prisma, PatFactorModel as PatFactorModelRow } from '@prisma/client';

import { toConflictIfRaced } from '../research/research.helper';
import { PAT_FACTORS_CONFIG, PatFactorsConfig } from './factors.config';
import {
  applyValueChanges,
  buildFactorView,
  getFactorModelSha256,
  getLegValueChange,
  isFactorModelStale,
  PatFactorModelInput,
  PatFactorPosition,
  PatValueChange,
  VALUE_EPSILON
} from './factors.helper';

@Injectable()
export class PatFactorsService {
  public constructor(
    @Inject(PAT_FACTORS_CONFIG) private readonly config: PatFactorsConfig,
    private readonly dataProviderService: DataProviderService,
    private readonly exchangeRateDataService: ExchangeRateDataService,
    private readonly portfolioService: PortfolioService,
    private readonly prismaService: PrismaService,
    private readonly symbolProfileService: SymbolProfileService
  ) {}

  public async getModels({
    userId
  }: {
    userId: string;
  }): Promise<PatFactorModelSummary[]> {
    const rows = await this.prismaService.patFactorModel.findMany({
      orderBy: [{ asOf: 'desc' }, { updatedAt: 'desc' }],
      where: { userId }
    });

    const now = new Date();

    return rows.map((row) => {
      return this.toSummary({ now, row });
    });
  }

  public async getModel({
    key,
    userId
  }: {
    key: string;
    userId: string;
  }): Promise<PatFactorModel | undefined> {
    const row = await this.prismaService.patFactorModel.findUnique({
      where: { userId_key: { key, userId } }
    });

    if (!row) {
      return undefined;
    }

    return {
      ...this.toSummary({ row, now: new Date() }),
      payload: row.payload as unknown as PatFactorModelPayload
    };
  }

  public async getTicketImpact({
    baseCurrency,
    key,
    userId
  }: {
    baseCurrency: string;
    key: string;
    userId: string;
  }): Promise<PatTicketImpact | undefined> {
    const ticket = await this.prismaService.patTradeTicket.findUnique({
      where: { userId_key: { key, userId } }
    });

    if (!ticket) {
      return undefined;
    }

    const now = new Date();
    const model = await this.getModelInForce({ now, userId });
    const positions = await this.getPositions({ userId });
    const legs = (ticket.legs ?? []) as unknown as PatTicketLeg[];

    const { cashByAccount, changes, notices } = await this.getLegChanges({
      baseCurrency,
      legs,
      userId
    });
    const { notices: applyNotices, positions: positionsAfter } =
      applyValueChanges({ cashByAccount, changes, positions });

    const ironGateConfigured = this.config.ironGateAccountIds.length > 0;

    return {
      after: buildFactorView({
        ironGateConfigured,
        model,
        computedAt: now,
        positions: positionsAfter
      }),
      before: buildFactorView({
        ironGateConfigured,
        model,
        positions,
        computedAt: now
      }),
      notices: [...notices, ...applyNotices],
      ticketKey: ticket.key,
      ticketRevision: ticket.revision
    };
  }

  public async getView({ userId }: { userId: string }): Promise<PatFactorView> {
    const now = new Date();
    const model = await this.getModelInForce({ now, userId });
    const positions = await this.getPositions({ userId });

    return buildFactorView({
      model,
      positions,
      computedAt: now,
      ironGateConfigured: this.config.ironGateAccountIds.length > 0
    });
  }

  /** Publishes the model, or replaces it if its content changed */
  public async upsertModel({
    data,
    key,
    userId
  }: {
    data: PatFactorModelPayload;
    key: string;
    userId: string;
  }): Promise<PatFactorModelUpsertResponse> {
    const sha256 = getFactorModelSha256(data);

    const existing = await this.prismaService.patFactorModel.findUnique({
      select: { sha256: true },
      where: { userId_key: { key, userId } }
    });

    if (existing?.sha256 === sha256) {
      return { key, sha256, changed: false, created: false };
    }

    const payload = data as unknown as Prisma.InputJsonValue;

    try {
      await this.prismaService.patFactorModel.upsert({
        create: { key, payload, sha256, userId, asOf: new Date(data.asOf) },
        update: { payload, sha256, asOf: new Date(data.asOf) },
        where: { userId_key: { key, userId } }
      });
    } catch (error) {
      throw toConflictIfRaced(error, `Model ${key}`);
    }

    return { key, sha256, changed: true, created: !existing };
  }

  /**
   * Turns each leg into a change of value in the base currency, from the
   * holdings of its account, a quote for a symbol which is not held there,
   * and the asset profile of a symbol which the portfolio does not hold yet.
   * Also gives the cash of each account, which pays for its buys.
   */
  private async getLegChanges({
    baseCurrency,
    legs,
    userId
  }: {
    baseCurrency: string;
    legs: PatTicketLeg[];
    userId: string;
  }) {
    const cashByAccount = new Map<string, number>();
    const changes: PatValueChange[] = [];
    const notices: string[] = [];

    const accountIds = [
      ...new Set(
        legs.map(({ accountId }) => {
          return accountId;
        })
      )
    ];

    const accounts = await this.prismaService.account.findMany({
      select: { currency: true, id: true },
      where: { id: { in: accountIds }, userId }
    });

    const holdingsByAccount = new Map<
      string,
      Map<string, { quantity: number; value: number }>
    >();

    for (const accountId of accountIds) {
      const { holdings } = await this.portfolioService.getDetails({
        userId,
        filters: [{ id: accountId, type: 'ACCOUNT' }]
      });

      cashByAccount.set(
        accountId,
        holdings
          .filter(({ assetProfile }) => {
            return assetProfile.assetSubClass === 'CASH';
          })
          .reduce((sum, { valueInBaseCurrency }) => {
            return sum + valueInBaseCurrency;
          }, 0)
      );

      holdingsByAccount.set(
        accountId,
        new Map(
          holdings.map(({ assetProfile, quantity, valueInBaseCurrency }) => {
            return [
              getAssetProfileIdentifier(assetProfile),
              { quantity, value: valueInBaseCurrency }
            ];
          })
        )
      );
    }

    const identifiers = legs.map(({ dataSource, symbol }) => {
      return { dataSource, symbol };
    });

    const profiles = new Map(
      (await this.symbolProfileService.getSymbolProfiles(identifiers)).map(
        (profile) => {
          return [getAssetProfileIdentifier(profile), profile];
        }
      )
    );

    for (const leg of legs) {
      const identifier = getAssetProfileIdentifier(leg);
      const label = `${leg.action === 'BUY' ? 'Buy' : 'Sell'} ${leg.symbol}`;
      const position = holdingsByAccount.get(leg.accountId)?.get(identifier);
      const accountCurrency = accounts.find(({ id }) => {
        return id === leg.accountId;
      })?.currency;

      let priceInBaseCurrency: number | undefined;

      if (position?.quantity > 0) {
        priceInBaseCurrency = position.value / position.quantity;
      } else if (leg.sizing.type === 'SHARES') {
        priceInBaseCurrency = await this.getPriceInBaseCurrency({
          baseCurrency,
          dataSource: leg.dataSource,
          symbol: leg.symbol
        });
      }

      const amountInBaseCurrency =
        leg.sizing.type === 'AMOUNT' && accountCurrency
          ? this.exchangeRateDataService.toCurrency(
              leg.sizing.value ?? 0,
              accountCurrency,
              baseCurrency
            )
          : undefined;

      const { notice, value } = getLegValueChange({
        amountInBaseCurrency,
        position,
        priceInBaseCurrency,
        action: leg.action,
        sizing: leg.sizing
      });

      if (value === null) {
        notices.push(`${label}: ${notice}, so the after view leaves it out.`);
        continue;
      }

      if (notice) {
        notices.push(`${label}: ${notice}.`);
      }

      const profile = profiles.get(identifier);

      changes.push({
        value,
        accountId: leg.accountId,
        block: this.getBlock(leg.accountId),
        dataSource: leg.dataSource,
        profile: profile
          ? {
              assetSubClass: profile.assetSubClass,
              countries: profile.countries,
              name: profile.name,
              sectors: profile.sectors
            }
          : undefined,
        symbol: leg.symbol
      });

      if (!profile && leg.action === 'BUY') {
        notices.push(
          `${label}: Ghostfolio has no profile of it yet, so its countries, its sectors and whether it is a single stock are unknown.`
        );
      }
    }

    return { cashByAccount, changes, notices };
  }

  private getBlock(accountId: string): PatFactorHoldingBlock {
    return this.config.ironGateAccountIds.includes(accountId)
      ? 'IRON_GATE'
      : 'OWN';
  }

  /** The model with the newest asOf */
  private async getModelInForce({
    now,
    userId
  }: {
    now: Date;
    userId: string;
  }): Promise<PatFactorModelInput | null> {
    const row = await this.prismaService.patFactorModel.findFirst({
      orderBy: [{ asOf: 'desc' }, { updatedAt: 'desc' }],
      where: { userId }
    });

    if (!row) {
      return null;
    }

    return {
      payload: row.payload as unknown as PatFactorModelPayload,
      summary: this.toSummary({ now, row })
    };
  }

  /**
   * Gives the holdings of each part of the portfolio. Ghostfolio gives the
   * holdings of the Iron Gate accounts; the own money is the rest of the
   * whole portfolio, which also catches activities without an account.
   */
  private async getPositions({
    userId
  }: {
    userId: string;
  }): Promise<PatFactorPosition[]> {
    const { ironGateAccountIds } = this.config;

    const { holdings } = await this.portfolioService.getDetails({ userId });

    const ironGateHoldings =
      ironGateAccountIds.length > 0
        ? (
            await this.portfolioService.getDetails({
              userId,
              filters: ironGateAccountIds.map<Filter>((id) => {
                return { id, type: 'ACCOUNT' };
              })
            })
          ).holdings
        : [];

    const ironGateValues = new Map<string, number>();
    const positions: PatFactorPosition[] = [];

    const toPosition = (
      { assetProfile }: (typeof holdings)[number],
      block: PatFactorHoldingBlock,
      value: number
    ): PatFactorPosition => {
      return {
        block,
        value,
        assetSubClass: assetProfile.assetSubClass ?? null,
        countries: (assetProfile.countries ?? []).map(({ code, weight }) => {
          return { code, weight };
        }),
        dataSource: assetProfile.dataSource,
        isCash: assetProfile.assetSubClass === 'CASH',
        name: assetProfile.name ?? assetProfile.symbol,
        sectors: (assetProfile.sectors ?? []).map(({ name, weight }) => {
          return { name, weight };
        }),
        symbol: assetProfile.symbol
      };
    };

    for (const holding of ironGateHoldings) {
      const identifier = getAssetProfileIdentifier(holding.assetProfile);

      ironGateValues.set(
        identifier,
        (ironGateValues.get(identifier) ?? 0) + holding.valueInBaseCurrency
      );

      positions.push(
        toPosition(holding, 'IRON_GATE', holding.valueInBaseCurrency)
      );
    }

    for (const holding of holdings) {
      const identifier = getAssetProfileIdentifier(holding.assetProfile);
      const ownValue =
        holding.valueInBaseCurrency - (ironGateValues.get(identifier) ?? 0);

      if (ownValue > VALUE_EPSILON) {
        positions.push(toPosition(holding, 'OWN', ownValue));
      }
    }

    return positions;
  }

  private async getPriceInBaseCurrency({
    baseCurrency,
    dataSource,
    symbol
  }: Pick<PatTicketLeg, 'dataSource' | 'symbol'> & { baseCurrency: string }) {
    try {
      const quotes = await this.dataProviderService.getQuotes({
        items: [{ dataSource, symbol }]
      });
      const quote = quotes[getAssetProfileIdentifier({ dataSource, symbol })];

      if (!(quote?.marketPrice > 0)) {
        return undefined;
      }

      return this.exchangeRateDataService.toCurrency(
        quote.marketPrice,
        quote.currency,
        baseCurrency
      );
    } catch {
      return undefined;
    }
  }

  private toSummary({
    now,
    row
  }: {
    now: Date;
    row: PatFactorModelRow;
  }): PatFactorModelSummary {
    const payload = row.payload as unknown as PatFactorModelPayload;

    return {
      asOf: row.asOf.toISOString(),
      factorEnd: payload.factorEnd,
      factorStart: payload.factorStart,
      hasCovariance: !!payload.covariance,
      isStale: isFactorModelStale({ now, asOf: row.asOf }),
      key: row.key,
      method: payload.method,
      publishedAt: row.updatedAt.toISOString(),
      scoreCount: payload.scores?.length ?? 0,
      sha256: row.sha256,
      source: payload.source
    };
  }
}
