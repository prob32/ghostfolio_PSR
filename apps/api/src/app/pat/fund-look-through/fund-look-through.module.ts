/**
 * Fork (prob32/ghostfolio_PSR): fund look-through, which fills the countries
 * and holdings of held funds from their N-PORT filings at the SEC.
 */
import { PrismaModule } from '@ghostfolio/api/services/prisma/prisma.module';

import { Module } from '@nestjs/common';

import { FundLookThroughController } from './fund-look-through.controller';
import { FundLookThroughService } from './fund-look-through.service';
import { SecEdgarClientService } from './sec-edgar-client.service';

@Module({
  controllers: [FundLookThroughController],
  imports: [PrismaModule],
  providers: [FundLookThroughService, SecEdgarClientService]
})
export class PatFundLookThroughModule {}
