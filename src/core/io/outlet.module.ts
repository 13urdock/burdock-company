import { Module } from '@nestjs/common';
import { OutletHub } from './outlet-hub';

@Module({ providers: [OutletHub], exports: [OutletHub] })
export class OutletModule {}
