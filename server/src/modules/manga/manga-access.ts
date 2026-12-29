import { Permission, isContentFilterEmpty } from '@bookorbit/types';
import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';

export function canAccessAdminMangaRepositories(user: RequestUser): boolean {
  return user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings);
}

export function assertMangaAccess(user: RequestUser): void {
  if ((!user.isSuperuser && !user.permissions.includes(Permission.MangaAccess)) || user.permissions.includes(Permission.DemoRestricted)) {
    throw new ForbiddenException('Manga access is required');
  }
  // Source catalogues do not have the metadata needed to enforce local content filters.
  if (user.contentFilters && !isContentFilterEmpty(user.contentFilters)) {
    throw new ForbiddenException('Manga sources are unavailable with content filters');
  }
}
