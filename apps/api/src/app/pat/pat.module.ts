/**
 * Fork (prob32/ghostfolio_PSR): root module of the fork's features. The
 * AppModule of upstream imports only this module, hence a new feature of the
 * fork does not touch the files of upstream.
 */
import { Module } from '@nestjs/common';

import { PatMarketModule } from './market/market.module';
import { PatSimplefinModule } from './simplefin/simplefin.module';

@Module({
  imports: [PatMarketModule, PatSimplefinModule]
})
export class PatModule {}
