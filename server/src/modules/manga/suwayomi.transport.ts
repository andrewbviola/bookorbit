import { BadGatewayException, BadRequestException, HttpException, NotFoundException } from '@nestjs/common';

import { readBoundedBytes, readBoundedText, ResponseTooLargeError } from '../../common/utils/bounded-response';
import { isRefusedDestination, safeFetch } from '../../common/utils/safe-fetch';
import type { SuwayomiImage, SuwayomiTarget } from './suwayomi.types';

const GRAPHQL_PATH = '/api/graphql';
const MAX_GRAPHQL_BYTES = 16 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 60_000;
const MAX_ERROR_DETAIL_LENGTH = 200;
const IMAGE_ACCEPT = 'image/avif, image/webp, image/png, image/jpeg, image/gif';

/** Suwayomi refused the document itself, so nothing in it ran and an older form can be tried. */
export class SuwayomiSchemaException extends BadGatewayException {
  constructor() {
    super('This version of Suwayomi is not supported');
  }
}

export async function postGraphql(
  target: SuwayomiTarget,
  query: string,
  variables: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const init = {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  };
  const body = await request(target, GRAPHQL_PATH, init, timeoutMs, (response) => readBoundedText(response, MAX_GRAPHQL_BYTES));

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new BadGatewayException('Suwayomi returned invalid JSON');
  }
  if (!isRecord(payload)) throw invalidResponse();
  if (Array.isArray(payload.errors) && payload.errors.length > 0) throw graphqlFailure(payload.errors);
  if (!isRecord(payload.data)) throw invalidResponse();
  return payload.data;
}

/** The caller owns `path`: it is joined to the configured server and never replaces it. */
export async function getImage(target: SuwayomiTarget, path: string, maxBytes: number): Promise<SuwayomiImage> {
  const init = { headers: { Accept: IMAGE_ACCEPT } };
  const data = await request(target, path, init, IMAGE_TIMEOUT_MS, (response) => readBoundedBytes(response, maxBytes));
  const contentType = rasterImageType(data);
  if (!contentType) throw new BadGatewayException('Suwayomi returned something that is not a supported image');
  return { data, contentType };
}

export function invalidResponse(): BadGatewayException {
  return new BadGatewayException('Suwayomi returned an invalid response');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function request<T>(
  target: SuwayomiTarget,
  path: string,
  init: RequestInit & { headers: Record<string, string> },
  timeoutMs: number,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const url = endpoint(target.baseUrl, path);
  const headers = { ...init.headers, ...authorizationHeader(target.authorization) };
  try {
    const response = await safeFetch(
      url.href,
      { ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) },
      { allowPrivate: target.allowPrivateAddress, blockLinkLocal: true, pinResolvedAddress: true },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw statusFailure(response, path);
    }
    return await read(response);
  } catch (error) {
    throw transportFailure(error);
  }
}

function endpoint(baseUrl: string, path: string): URL {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new BadRequestException('Suwayomi address is invalid');
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new BadRequestException('Suwayomi address must use http or https');
  if (base.username || base.password) throw new BadRequestException('Suwayomi address must not contain a username or password');
  base.pathname = `${base.pathname.replace(/\/+$/, '')}${path}`;
  base.search = '';
  base.hash = '';
  return base;
}

/** Checked here because the HTTP client quotes a header value it refuses in its error message. */
function authorizationHeader(authorization: string | null): Record<string, string> {
  if (!authorization) return {};
  if (!/^[\x20-\x7e]+$/.test(authorization)) throw new BadRequestException('Suwayomi authorization is not a valid header value');
  return { Authorization: authorization };
}

function statusFailure({ status, headers }: Response, path: string): HttpException {
  // Suwayomi 2.4 answers a wrong Basic credential with a 404 that still carries the challenge.
  if (status === 401 || status === 403 || headers.has('www-authenticate')) return rejectedAuthorization();
  if (status >= 300 && status < 400) return new BadGatewayException('Suwayomi redirected the request. Configure the address it redirects to');
  if (status === 404) {
    return path === GRAPHQL_PATH ? new BadGatewayException('No Suwayomi server answers at this address') : new NotFoundException('Image not found');
  }
  return new BadGatewayException(`Suwayomi answered ${status}`);
}

/** Error text from below is never repeated: it can quote the address or a header. */
function transportFailure(error: unknown): HttpException {
  if (error instanceof HttpException) return error;
  if (isRefusedDestination(error)) return new BadRequestException((error.cause as Error).message);
  if (error instanceof ResponseTooLargeError) return new BadGatewayException('Suwayomi returned more data than BookOrbit will read');
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return new BadGatewayException('Suwayomi did not answer in time');
  }
  const code = transportCode(error);
  return new BadGatewayException(code ? `Could not reach Suwayomi (${code})` : 'Could not reach Suwayomi');
}

function transportCode(error: unknown): string | null {
  const cause = error instanceof Error ? (error.cause as { code?: unknown; errors?: { code?: unknown }[] } | undefined) : undefined;
  const code = cause?.code ?? cause?.errors?.[0]?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,60}$/.test(code) ? code : null;
}

function graphqlFailure(errors: unknown[]): HttpException {
  const detail = errorDetail(errors.find(isRecord)?.message);
  // The message is the only sign: Suwayomi leaves out the classification GraphQL Java gives this error.
  if (detail?.startsWith('Validation error (')) return new SuwayomiSchemaException();
  if (detail && /^(unauthorized|forbidden)\b/i.test(detail)) return rejectedAuthorization();
  return new BadGatewayException(detail ? `Suwayomi could not complete the request: ${detail}` : 'Suwayomi could not complete the request');
}

/** Suwayomi appends a stack trace to every message, and a source's message can hold a signed URL. */
function errorDetail(message: unknown): string | null {
  if (typeof message !== 'string') return null;
  const detail = message
    .split(/[\r\n]/, 1)[0]
    .replace(/^Exception while fetching data \([^)]*\)\s*:\s*/, '')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .trim()
    .slice(0, MAX_ERROR_DETAIL_LENGTH);
  return detail && detail !== 'null' ? detail : null;
}

function rejectedAuthorization(): BadGatewayException {
  return new BadGatewayException('Suwayomi rejected the authorization');
}

/** What the bytes say, whatever the Content-Type claims: an SVG or a page of HTML can carry script. */
function rasterImageType(data: Buffer): string | null {
  const ascii = (start: number, end: number) => data.subarray(start, end).toString('latin1');
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp' && hasAvifBrand(data)) return 'image/avif';
  return null;
}

function hasAvifBrand(data: Buffer): boolean {
  const end = Math.min(data.readUInt32BE(0), data.length, 256);
  for (let offset = 8; offset + 4 <= end; offset += 4) {
    // Bytes 12 to 15 are the minor version, not a brand.
    if (offset === 12) continue;
    const brand = data.subarray(offset, offset + 4).toString('latin1');
    if (brand === 'avif' || brand === 'avis') return true;
  }
  return false;
}
