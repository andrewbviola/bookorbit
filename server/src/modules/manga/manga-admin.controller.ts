import { AuditAction, AuditResource, Permission } from '@bookorbit/types';
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  CreateMangaRepositoryDto,
  InstallMangaExtensionDto,
  MangaPageDto,
  UpdateMangaExtensionSettingsDto,
  UpdateMangaRepositoryDto,
} from './dto/manga.dto';
import { MangaRepositoriesService } from './manga-repositories.service';

const audit = (description: string) => Auditable({ action: AuditAction.AppSettingsUpdate, resource: AuditResource.AppSettings, description });

@Controller('manga/admin/repositories')
@RequirePermission(Permission.ManageAppSettings)
@ForbidPermission(Permission.DemoRestricted)
@InteractiveOnly()
export class MangaAdminController {
  constructor(private readonly repositories: MangaRepositoriesService) {}

  @Get()
  list() {
    return this.repositories.list();
  }

  @Post()
  @audit('Connected a manga repository')
  create(@Body() dto: CreateMangaRepositoryDto, @CurrentUser() user: RequestUser) {
    return this.repositories.create(dto, user.id);
  }

  @Patch(':id')
  @audit('Updated a manga repository')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateMangaRepositoryDto) {
    return this.repositories.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @audit('Disconnected a manga repository')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.repositories.remove(id);
  }

  @Get(':id/extensions')
  extensions(@Param('id', ParseIntPipe) id: number, @Query() query: MangaPageDto) {
    return this.repositories.extensions(id, query);
  }

  @Post(':id/install')
  @HttpCode(HttpStatus.OK)
  @audit('Installed a manga extension on Suwayomi')
  install(@Param('id', ParseIntPipe) id: number, @Body() dto: InstallMangaExtensionDto) {
    return this.repositories.refresh(id, dto.pkgName);
  }

  @Post(':id/uninstall')
  @HttpCode(HttpStatus.OK)
  @audit('Removed a manga extension from Suwayomi')
  uninstall(@Param('id', ParseIntPipe) id: number, @Body() dto: InstallMangaExtensionDto) {
    return this.repositories.uninstall(id, dto.pkgName);
  }

  @Patch(':id/extensions')
  @HttpCode(HttpStatus.OK)
  @audit('Updated manga extension visibility or library settings')
  updateExtension(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateMangaExtensionSettingsDto) {
    return this.repositories.updateExtensionSettings(id, dto);
  }

  @Post(':id/refresh')
  @HttpCode(HttpStatus.OK)
  @audit('Refreshed a manga repository')
  refresh(@Param('id', ParseIntPipe) id: number) {
    return this.repositories.refresh(id);
  }
}
