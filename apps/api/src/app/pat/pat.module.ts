/**
 * Fork (prob32/ghostfolio_PSR): root module of the fork's features. The
 * AppModule of upstream imports only this module, hence a new feature of the
 * fork does not touch the files of upstream.
 */
import { Module } from '@nestjs/common';

import { PatSimplefinModule } from './simplefin/simplefin.module';

@Module({
  imports: [PatSimplefinModule]
})
export class PatModule {}
