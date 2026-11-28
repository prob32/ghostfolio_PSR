/**
 * Fork (prob32/ghostfolio_PSR): SimpleFIN connector. Registered in AppModule
 * with one line, everything else lives in this folder.
 */
import { AccountBalanceModule } from '@ghostfolio/api/services/account-balance/account-balance.module';
import { AccountModule } from '@ghostfolio/api/services/account/account.module';
import { DataProviderModule } from '@ghostfolio/api/services/data-provider/data-provider.module';
import { ImportModule } from '@ghostfolio/api/services/import/import.module';
import { PlatformModule } from '@ghostfolio/api/services/platform/platform.module';
import { PrismaModule } from '@ghostfolio/api/services/prisma/prisma.module';
import { UserModule } from '@ghostfolio/api/services/user/user.module';

import { Module } from '@nestjs/common';

import { SimplefinClientService } from './simplefin-client.service';
import { SimplefinSyncService } from './simplefin-sync.service';
import { SimplefinController } from './simplefin.controller';

@Module({
  controllers: [SimplefinController],
  exports: [SimplefinSyncService],
  imports: [
    AccountBalanceModule,
    AccountModule,
    DataProviderModule,
    ImportModule,
    PlatformModule,
    PrismaModule,
    UserModule
  ],
  providers: [SimplefinClientService, SimplefinSyncService]
})
export class PatSimplefinModule {}
