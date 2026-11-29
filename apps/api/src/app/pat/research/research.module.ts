/**
 * Fork (prob32/ghostfolio_PSR): the Research tab of the portfolio: the
 * research notes of the library and the trade tickets.
 */
import { PrismaModule } from '@ghostfolio/api/services/prisma/prisma.module';

import { Module } from '@nestjs/common';

import { PatResearchController } from './research.controller';
import { PatResearchService } from './research.service';
import { getPatTicketConfig, PAT_TICKET_CONFIG } from './ticket.config';
import { PatTicketController } from './ticket.controller';
import { PatTicketService } from './ticket.service';

@Module({
  controllers: [PatResearchController, PatTicketController],
  imports: [PrismaModule],
  providers: [
    PatResearchService,
    PatTicketService,
    {
      provide: PAT_TICKET_CONFIG,
      useFactory: () => {
        return getPatTicketConfig();
      }
    }
  ]
})
export class PatResearchModule {}
