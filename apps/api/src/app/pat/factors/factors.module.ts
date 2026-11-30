/**
 * Fork (prob32/ghostfolio_PSR): the Factors tab of the portfolio: the factor
 * models and the live view of the leans, the risk and the guardrails.
 */
import { PortfolioModule } from '@ghostfolio/api/app/portfolio/portfolio.module';
import { DataProviderModule } from '@ghostfolio/api/services/data-provider/data-provider.module';
import { ExchangeRateDataModule } from '@ghostfolio/api/services/exchange-rate-data/exchange-rate-data.module';
import { PrismaModule } from '@ghostfolio/api/services/prisma/prisma.module';
import { SymbolProfileModule } from '@ghostfolio/api/services/symbol-profile/symbol-profile.module';

import { Module } from '@nestjs/common';

import { getPatFactorsConfig, PAT_FACTORS_CONFIG } from './factors.config';
import { PatFactorsController } from './factors.controller';
import { PatFactorsService } from './factors.service';

@Module({
  controllers: [PatFactorsController],
  imports: [
    DataProviderModule,
    ExchangeRateDataModule,
    PortfolioModule,
    PrismaModule,
    SymbolProfileModule
  ],
  providers: [
    PatFactorsService,
    {
      provide: PAT_FACTORS_CONFIG,
      useFactory: () => {
        return getPatFactorsConfig();
      }
    }
  ]
})
export class PatFactorsModule {}
