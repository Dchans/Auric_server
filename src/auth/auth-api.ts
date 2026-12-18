import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthAccount } from '../common/types/auth-account.type';

export const defaultAuthApiUrl = 'http://local-api-auth-1:3000';
const logger = new Logger('AuthApi');

interface AuthApiResponse {
  accessToken: string;
  refreshToken: string;
  expiresAt?: string;
  refreshExpiresAt?: string;
  user: AuthAccount;
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export async function authenticateWithAuthApi(
  authApiUrl: string,
  credentials: { identifier: string; password: string },
  fallbackUrl?: string,
): Promise<AuthApiResponse> {
  const signal = AbortSignal.timeout(8000);
  const request: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(credentials),
    redirect: 'error',
    signal,
  };
  const login = (baseUrl: string) => fetch(`${baseUrl}/auth/login`, request);
  let response = await login(authApiUrl).catch(() => null);
  if (!response && fallbackUrl && !signal.aborted) {
    response = await login(fallbackUrl).catch(() => null);
  }

  if (!response || response.status >= 500) {
    void response?.body?.cancel().catch(() => undefined);
    logger.warn(response ? `Auth service returned HTTP ${response.status} during sign-in` : 'Auth service could not be reached during sign-in');
    throw new ServiceUnavailableException('Authentication service is temporarily unavailable.');
  }
  if (response.status === HttpStatus.TOO_MANY_REQUESTS) {
    void response.body?.cancel().catch(() => undefined);
    throw new HttpException('Too many sign-in attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
  }

  const data = await response.json().catch(() => null) as (Partial<AuthApiResponse> & { message?: unknown }) | null;
  if (isNonemptyString(data?.message)) {
    if (response.status === HttpStatus.UNAUTHORIZED) {
      throw new UnauthorizedException('Invalid username or password.');
    }
    if (response.status === HttpStatus.FORBIDDEN) {
      throw new ForbiddenException(data.message);
    }
    if (response.status === HttpStatus.BAD_REQUEST) {
      throw new BadRequestException(data.message);
    }
  }

  if (!response.ok || !isNonemptyString(data?.accessToken) || !isNonemptyString(data?.refreshToken) ||
    !isNonemptyString(data?.user?.id) || !isNonemptyString(data.user.email)) {
    logger.warn(`Auth service returned an invalid sign-in response (HTTP ${response.status})`);
    throw new ServiceUnavailableException('Authentication service returned an invalid response.');
  }

  return { ...data, accessToken: data.accessToken, refreshToken: data.refreshToken, user: data.user };
}
