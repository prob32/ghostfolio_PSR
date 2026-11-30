/**
 * Fork (prob32/ghostfolio_PSR): the full API tools of the model context
 * protocol. The transport of upstream's McpModule lists them, since it serves
 * the tools of every controller of the application.
 */
import { PrismaModule } from '@ghostfolio/api/services/prisma/prisma.module';
import { DataGatheringQueueModule } from '@ghostfolio/api/services/queues/data-gathering/data-gathering.module';

import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { PatApiClientService } from './pat-api-client.service';
import { PatApiJournalService } from './pat-api-journal.service';
import { PatApiMcpController } from './pat-api-mcp.controller';
import { PatApiRouteCatalogService } from './pat-api-route-catalog.service';
import { getPatApiConfig } from './pat-api.config';
import { PAT_API_CONFIG } from './pat-api.constants';
import { PatApiService } from './pat-api.service';
import { PatGatherService } from './pat-gather.service';
import { PatMemoryProbeService } from './pat-memory-probe.service';

@Module({
  controllers: [PatApiMcpController],
  imports: [
    DataGatheringQueueModule,
    DiscoveryModule,
    // Signs the token of a call to the REST API like the AuthModule does
    JwtModule.register({ secret: process.env.JWT_SECRET_KEY }),
    PrismaModule
  ],
  providers: [
    { provide: PAT_API_CONFIG, useFactory: () => getPatApiConfig() },
    PatApiClientService,
    PatApiJournalService,
    PatApiRouteCatalogService,
    PatApiService,
    PatGatherService,
    PatMemoryProbeService
  ]
})
export class PatApiModule {}
