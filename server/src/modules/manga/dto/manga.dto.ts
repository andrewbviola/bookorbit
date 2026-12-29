import type {
  AddMangaTitleOptions,
  CreateMangaRepository,
  MangaBrowseMode,
  MangaSplitMode,
  UpdateMangaExtensionSettings,
  UpdateMangaRepository,
} from '@bookorbit/types';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const IfProvided = () => ValidateIf((_obj, value) => value !== undefined);
const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

class MangaConnectionDto {
  @IfProvided()
  @IsString()
  @MaxLength(2048)
  @Matches(/^[\x20-\x7e]*$/)
  authorization?: string;

  @IfProvided()
  @IsBoolean()
  allowPrivateAddress?: boolean;

  @IfProvided()
  @IsBoolean()
  enabled?: boolean;

  @IfProvided()
  @IsBoolean()
  adminOnly?: boolean;

  @IfProvided()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @ValidateIf((_obj, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(100)
  libraryName?: string | null;

  @IfProvided()
  @IsBoolean()
  hideFromRecents?: boolean;
}

export class CreateMangaRepositoryDto extends MangaConnectionDto implements CreateMangaRepository {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  baseUrl!: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  indexUrl!: string;
}

export class UpdateMangaRepositoryDto extends MangaConnectionDto implements UpdateMangaRepository {
  @IfProvided()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;
}

export class InstallMangaExtensionDto {
  @IsString()
  @MaxLength(255)
  @Matches(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/)
  pkgName!: string;
}

export class UpdateMangaExtensionSettingsDto extends InstallMangaExtensionDto implements UpdateMangaExtensionSettings {
  @IfProvided()
  @IsBoolean()
  adminOnly?: boolean;

  @IfProvided()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @ValidateIf((_obj, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(100)
  libraryName?: string | null;

  @IfProvided()
  @IsBoolean()
  hideFromRecents?: boolean;
}

export class MangaSourceParamsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  repositoryId!: number;

  @IsString()
  @Matches(/^-?\d{1,19}$/)
  sourceId!: string;
}

export class MangaTitleParamsDto extends MangaSourceParamsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  mangaId!: number;
}

class MangaQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;

  @IfProvided()
  @Trim()
  @IsString()
  @MaxLength(200)
  q?: string;
}

export class MangaBrowseDto extends MangaQueryDto {
  @IsIn(['popular', 'latest', 'search'])
  mode: MangaBrowseMode = 'popular';
}

export class MangaPageDto extends MangaQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 50;
}

export class AddMangaTitleDto implements AddMangaTitleOptions {
  @IfProvided()
  @IsIn(['single', 'volumes'])
  splitMode?: MangaSplitMode;

  @IfProvided()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  chaptersPerVolume?: number;

  @IfProvided()
  @IsBoolean()
  download?: boolean;
}

export class RemoveMangaBookQueryDto {
  @IfProvided()
  @IsIn(['book', 'series'])
  scope?: 'book' | 'series';
}
