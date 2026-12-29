import { Permission } from '@bookorbit/types';
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { AddMangaTitleDto, MangaBrowseDto, MangaPageDto, MangaSourceParamsDto, MangaTitleParamsDto, RemoveMangaBookQueryDto } from './dto/manga.dto';
import { MangaCatalogService } from './manga-catalog.service';
import { MangaDownloadService } from './manga-download.service';
import { MangaLibraryService } from './manga-library.service';

const titles = 'repositories/:repositoryId/sources/:sourceId/titles';
const remoteLimit = { default: { limit: 60, ttl: 60_000 } };

@Controller('manga')
@RequirePermission(Permission.MangaAccess)
@ForbidPermission(Permission.DemoRestricted)
@InteractiveOnly()
export class MangaController {
  constructor(
    private readonly catalog: MangaCatalogService,
    private readonly library: MangaLibraryService,
    private readonly downloads: MangaDownloadService,
  ) {}

  @Get('repositories')
  repositories(@CurrentUser() user: RequestUser) {
    return this.catalog.repositories(user);
  }

  @Get(titles)
  @Throttle(remoteLimit)
  browse(@Param() params: MangaSourceParamsDto, @Query() query: MangaBrowseDto, @CurrentUser() user: RequestUser) {
    return this.catalog.browse(params, query, user);
  }

  @Get(`${titles}/:mangaId`)
  @Throttle(remoteLimit)
  detail(@Param() params: MangaTitleParamsDto, @CurrentUser() user: RequestUser) {
    return this.catalog.detail(params, user);
  }

  @Get(`${titles}/:mangaId/cover`)
  async cover(@Param() params: MangaTitleParamsDto, @CurrentUser() user: RequestUser, @Res() reply: FastifyReply) {
    const image = await this.catalog.cover(params, user);
    return reply.header('Cache-Control', 'private, max-age=300').header('X-Content-Type-Options', 'nosniff').type(image.contentType).send(image.data);
  }

  @Post(`${titles}/:mangaId/add`)
  @Throttle(remoteLimit)
  add(@Param() params: MangaTitleParamsDto, @CurrentUser() user: RequestUser, @Body() body?: AddMangaTitleDto) {
    return this.library.add(params, user, body);
  }

  @Get('books/:bookId/chapters')
  chapters(@Param('bookId', ParseIntPipe) bookId: number, @Query() query: MangaPageDto, @CurrentUser() user: RequestUser) {
    return this.library.chapters(bookId, query, user);
  }

  @Post('books/:bookId/refresh')
  @Throttle(remoteLimit)
  @HttpCode(HttpStatus.OK)
  refresh(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser) {
    return this.library.refresh(bookId, user);
  }

  @Get('books/:bookId/download')
  downloadStatus(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser) {
    return this.downloads.status(bookId, user);
  }

  @Post('books/:bookId/download')
  @HttpCode(HttpStatus.OK)
  startDownload(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser) {
    return this.downloads.start(bookId, user);
  }

  @Delete('books/:bookId/download')
  @HttpCode(HttpStatus.OK)
  cancelDownload(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser) {
    return this.downloads.cancel(bookId, user);
  }

  @Delete('books/:bookId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('bookId', ParseIntPipe) bookId: number, @Query() query: RemoveMangaBookQueryDto, @CurrentUser() user: RequestUser) {
    return this.library.remove(bookId, user, query.scope);
  }
}
