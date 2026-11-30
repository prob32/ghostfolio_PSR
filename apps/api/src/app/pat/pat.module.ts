/**
 * Fork (prob32/ghostfolio_PSR): root module of the fork's features. The
 * AppModule of upstream imports only this module, hence a new feature of the
 * fork does not touch the files of upstream.
 */
import { Module } from '@nestjs/common';

import { PatApiModule } from './api/pat-api.module';
import { PatFactorsModule } from './factors/factors.module';
import { PatFundLookThroughModule } from './fund-look-through/fund-look-through.module';
import { PatMarketModule } from './market/market.module';
import { PatResearchModule } from './research/research.module';
import { PatSimplefinModule } from './simplefin/simplefin.module';

@Module({
  imports: [
    PatApiModule,
    PatFactorsModule,
    PatFundLookThroughModule,
    PatMarketModule,
    PatResearchModule,
    PatSimplefinModule
  ]
})
export class PatModule {}
