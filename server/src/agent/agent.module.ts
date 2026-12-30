import { Module } from '@nestjs/common';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { PrintImpositionService } from './print-imposition.service';
import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [DatabaseModule, StorageModule],
  controllers: [AgentController],
  providers: [AgentService, PrintImpositionService],
  exports: [AgentService, PrintImpositionService],
})
export class AgentModule {}
