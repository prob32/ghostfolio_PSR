/**
 * Fork (prob32/ghostfolio_PSR): read-only market tools of the model context
 * protocol. The transport of upstream's McpModule lists them, since it serves
 * the tools of every controller of the application.
 */
import { ConfigurationModule } from '@ghostfolio/api/services/configuration/configuration.module';
import { DataProviderModule } from '@ghostfolio/api/services/data-provider/data-provider.module';
import { SymbolModule } from '@ghostfolio/api/services/symbol/symbol.module';
import { UserModule } from '@ghostfolio/api/services/user/user.module';

import { Module } from '@nestjs/common';

import { PatMarketMcpController } from './market-mcp.controller';
import { PatMarketService } from './market.service';

@Module({
  controllers: [PatMarketMcpController],
  imports: [ConfigurationModule, DataProviderModule, SymbolModule, UserModule],
  providers: [PatMarketService]
})
export class PatMarketModule {}
