import { Module } from '@nestjs/common';
import { MangaModule } from '../../manga/manga.module';
import { BookModule } from '../../book/book.module';
import { CbzController } from './cbz.controller';
import { CbzService } from './cbz.service';

@Module({
  imports: [BookModule, MangaModule],
  controllers: [CbzController],
  providers: [CbzService],
})
export class CbzModule {}
