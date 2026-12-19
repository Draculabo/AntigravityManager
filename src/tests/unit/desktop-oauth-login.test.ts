import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleAPIService } from '@/modules/cloud-account/services/GoogleAPIService';
import { DesktopOAuthLogin } from '@/modules/cloud-account/ipc/desktop-oauth-login';
import { HeadlessOAuthSessionService } from '@/modules/cloud-account/services/headless-oauth-session.service';
import {
  DesktopOAuthLoginError,
  toDesktopOAuthLoginORPCError,
} from '@/modules/cloud-account/services/desktop-oauth-login.error';
import type { CloudAccount } from '@/modules/cloud-account/types';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import { ConfigManager } from '@/modules/config/ipc/manager';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { diagnosticId, loginDiagnostic } from '../fixtures/oauth-diagnostic';
import { GoogleLoginOperation } from '@/modules/cloud-account/services/google-login-operation';
import {
  UpstreamProxyConfigurationError,
  UPSTREAM_PROXY_CONFIGURATION_MESSAGE,
} from '@/modules/config/upstream-proxy.schema';

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }));

const sessions: HeadlessOAuthSessionService[] = [];
const view: CloudAccountView = {
  id: '11111111-1111-4111-8111-111111111111',
  provider: 'google',
  email: 'example@example.com',
  created_at: 1,
  last_used: 1,
  proxy_configured: false,
};

async function callback(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      })
      .once('error', reject);
  });
}

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.stop()));
  vi.restoreAllMocks();
});

describe('desktop owner-side OAuth login', () => {
  it('reuses only the current prepared result after an automatic callback', async () => {
    vi.spyOn(GoogleAPIService, 'getActiveOAuthClientKey').mockReturnValue('client-a');
    vi.spyOn(GoogleAPIService, 'getAuthUrl').mockImplementation((_key, session) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('redirect_uri', session.redirectUri);
      url.searchParams.set('state', session.state);
      return url.toString();
    });
    const enroll = vi.fn(async () => ({ id: view.id, email: view.email }) as CloudAccount);
    const session = new HeadlessOAuthSessionService(enroll);
    sessions.push(session);
    const writeClipboard = vi.fn<(url: string) => void>();
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal: vi.fn(),
      writeClipboard,
      loadView: vi.fn(async () => view),
    });
    const first = await login.prepared.prepare();
    await login.prepared.copy(first.sessionId);
    const authorization = new URL(writeClipboard.mock.calls[0][0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    expect(await callback(`${redirect}?code=automatic&state=${state}`)).toBe(200);
    await expect(login.prepared.wait(first.sessionId)).resolves.toEqual(view);
    await expect(login.prepared.submit(first.sessionId, 'late-code')).resolves.toBeUndefined();
    expect(enroll).toHaveBeenCalledOnce();
    await login.prepared.cancel(first.sessionId);
    await expect(login.prepared.submit(first.sessionId, 'late-code')).rejects.toMatchObject({
      loginCode: 'login-cancelled',
    });
    const second = await login.prepared.prepare();
    await expect(login.prepared.submit(first.sessionId, 'late-code')).rejects.toMatchObject({
      loginCode: 'login-cancelled',
    });
    await login.prepared.cancel(second.sessionId);
    expect(enroll).toHaveBeenCalledOnce();
  });

  it.each([
    '',
    '   ',
    'invalid-address',
    'socks5://localhost:1080',
    'http://user:%ZZ@localhost:7890',
  ])('rejects an invalid enabled proxy before opening the browser: %s', async (url) => {
    const configured = {
      ...DEFAULT_APP_CONFIG,
      proxy: { ...DEFAULT_APP_CONFIG.proxy, upstream_proxy: { enabled: true, url } },
    };
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue(configured);
    const enroll = vi.fn();
    const session = new HeadlessOAuthSessionService(enroll);
    sessions.push(session);
    const openExternal = vi.fn();
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal,
      loadView: vi.fn(),
    });

    await expect(login.start()).rejects.toMatchObject({ loginCode: 'proxy-configuration-invalid' });
    expect(openExternal).not.toHaveBeenCalled();
    expect(enroll).not.toHaveBeenCalled();

    configured.proxy.upstream_proxy = { enabled: false, url };
    openExternal.mockRejectedValueOnce(new Error('synthetic browser failure'));
    await expect(login.start()).rejects.toMatchObject({ loginCode: 'browser-open-failed' });
    expect(openExternal).toHaveBeenCalledOnce();
  });

  it('reports a proxy changed to an invalid state during authorization', async () => {
    vi.spyOn(GoogleAPIService, 'getAuthUrl').mockReturnValue('https://accounts.google.com/');
    const session = new HeadlessOAuthSessionService(
      vi.fn().mockRejectedValue(new UpstreamProxyConfigurationError()),
    );
    sessions.push(session);
    const openExternal = vi.fn(async () => {});
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal,
      loadView: vi.fn(),
    });
    const pending = login.start();
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    login.submitCode('4/synthetic-code');
    await expect(pending).rejects.toMatchObject({ loginCode: 'proxy-configuration-invalid' });
  });

  it('closes a cancelled prepared listener and keeps a fresh session usable after an open failure', async () => {
    vi.spyOn(GoogleAPIService, 'getActiveOAuthClientKey').mockReturnValue('client-a');
    vi.spyOn(GoogleAPIService, 'getAuthUrl').mockImplementation((_key, session) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('redirect_uri', session.redirectUri);
      url.searchParams.set('state', session.state);
      return url.toString();
    });
    const enroll = vi.fn(async () => ({ id: view.id, email: view.email }) as CloudAccount);
    const session = new HeadlessOAuthSessionService(enroll);
    sessions.push(session);
    const openExternal = vi.fn<(url: string) => Promise<void>>();
    const writeClipboard = vi.fn<(url: string) => void>();
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal,
      writeClipboard,
      loadView: vi.fn(async () => view),
    });

    const first = await login.prepared.prepare();
    expect(first).toEqual({ sessionId: expect.any(String) });
    expect(openExternal).not.toHaveBeenCalled();
    await login.prepared.copy(first.sessionId);
    const old = new URL(writeClipboard.mock.calls[0][0]);
    await expect(login.start()).rejects.toMatchObject({ loginCode: 'login-active' });
    await login.prepared.cancel(first.sessionId);
    await expect(login.prepared.wait(first.sessionId)).rejects.toMatchObject({
      loginCode: 'login-cancelled',
    });
    await expect(callback(`${old.searchParams.get('redirect_uri')}?code=late`)).rejects.toThrow();

    const next = await login.prepared.prepare();
    await expect(login.prepared.copy(first.sessionId)).rejects.toMatchObject({
      loginCode: 'login-cancelled',
    });
    await login.prepared.cancel(first.sessionId);
    openExternal.mockRejectedValueOnce(new Error('synthetic browser failure'));
    await expect(login.prepared.open(next.sessionId)).rejects.toMatchObject({
      loginCode: 'browser-open-failed',
    });
    await login.prepared.copy(next.sessionId);
    const authorization = new URL(writeClipboard.mock.calls[1][0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    expect(() => login.submitCode(`${redirect}?code=4%2Fmanual&state=${state}`)).toThrow();
    await expect(
      login.prepared.submit(next.sessionId, `${redirect}?code=4%2Fmanual&state=wrong`),
    ).rejects.toMatchObject({ loginCode: 'invalid-manual-input' });
    expect(enroll).not.toHaveBeenCalled();
    await login.prepared.submit(next.sessionId, `${redirect}?code=4%2Fmanual&state=${state}`);
    await expect(login.prepared.wait(next.sessionId)).resolves.toEqual(view);
    await expect(login.prepared.open(next.sessionId)).rejects.toMatchObject({
      loginCode: 'login-cancelled',
    });
    expect(enroll).toHaveBeenCalledExactlyOnceWith('4/manual', {
      oauthClientKey: 'client-a',
      redirectUri: redirect,
      operation: expect.any(GoogleLoginOperation),
    });
  });

  it('keeps a rejected manual callback retryable and accepts the current browser session', async () => {
    vi.spyOn(GoogleAPIService, 'getActiveOAuthClientKey').mockReturnValue('client-a');
    vi.spyOn(GoogleAPIService, 'getAuthUrl').mockImplementation((_key, session) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('redirect_uri', session.redirectUri);
      url.searchParams.set('state', session.state);
      return url.toString();
    });
    const enrollment = Promise.withResolvers<CloudAccount>();
    const enroll = vi.fn(async () => enrollment.promise);
    const session = new HeadlessOAuthSessionService(enroll);
    sessions.push(session);
    const openExternal = vi.fn(async (_url: string) => {});
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal,
      loadView: vi.fn(async () => view),
    });

    const pending = login.start();
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    const redirect = new URL(openExternal.mock.calls[0][0]).searchParams.get('redirect_uri');
    const state = new URL(openExternal.mock.calls[0][0]).searchParams.get('state');
    let invalid: unknown;
    try {
      login.submitCode(`${redirect}?code=private-rejected-code&state=wrong-private-state`);
    } catch (error) {
      invalid = error;
    }
    expect(invalid).toMatchObject({
      loginCode: 'invalid-manual-input',
      diagnostic: {
        stage: 'authorization',
        reason: 'malformed-response',
        accountCommit: 'not-attempted',
        reporting: { state: 'not-reported', reason: 'expected-outcome' },
      },
    });
    const publicError = toDesktopOAuthLoginORPCError(invalid);
    expect(publicError.status).toBe(400);
    expect(JSON.stringify(publicError)).not.toMatch(/private-rejected-code|wrong-private-state/u);
    expect(enroll).not.toHaveBeenCalled();
    login.submitCode(`${redirect}?code=4%2Fmanual-code&state=${state}`);
    await vi.waitFor(() => expect(enroll).toHaveBeenCalledOnce());
    let rejectedCode: unknown;
    try {
      login.submitCode('4/replay-before-completion');
    } catch (error) {
      rejectedCode = error;
    }
    expect(rejectedCode).toMatchObject({
      loginCode: 'login-failed',
      diagnostic: {
        stage: 'authorization',
        reason: 'unavailable',
        accountCommit: 'uncertain',
        reporting: { state: 'not-reported', reason: 'expected-outcome' },
      },
    });
    enrollment.resolve({ id: view.id, email: view.email } as CloudAccount);
    expect(await pending).toEqual(view);
    expect(enroll).toHaveBeenCalledExactlyOnceWith('4/manual-code', {
      oauthClientKey: 'client-a',
      redirectUri: redirect,

      operation: expect.any(GoogleLoginOperation),
    });
    expect(() => login.submitCode('4/replay')).toThrow();
  });

  it('retires a failed manual authorization and lets the same login owner start fresh', async () => {
    vi.spyOn(GoogleAPIService, 'getActiveOAuthClientKey').mockReturnValue('client-a');
    vi.spyOn(GoogleAPIService, 'getAuthUrl').mockImplementation((_key, session) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('redirect_uri', session.redirectUri);
      url.searchParams.set('state', session.state);
      return url.toString();
    });
    const exchange = Promise.withResolvers<CloudAccount>();
    exchange.promise.catch(() => undefined);
    const enroll = vi
      .fn(async () => ({ id: view.id, email: view.email }) as CloudAccount)
      .mockImplementationOnce(() => exchange.promise);
    const reload = vi.fn(async () => true);
    const session = new HeadlessOAuthSessionService(enroll, reload);
    sessions.push(session);
    const startSession = vi.spyOn(session, 'start');
    const openExternal = vi.fn(async (_url: string) => {});
    const loadView = vi.fn(async () => view);
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal,
      loadView,
    });

    const pending = login.start();
    const failed = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    const first = await startSession.mock.results[0].value;
    const authorization = new URL(openExternal.mock.calls[0][0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth-callback$/);
    expect(state).toBeTruthy();
    expect(await callback(`${redirect}?code=4/failed-manual-code&state=incorrect`)).toBe(400);
    expect(enroll).not.toHaveBeenCalled();
    try {
      login.submitCode('4/failed-manual-code');
      await vi.waitFor(() => expect(enroll).toHaveBeenCalledOnce());
      expect(session.status(first.sessionId)).toEqual({ state: 'pending' });
      expect(session.completeCode(first.sessionId, '4/failed-manual-code')).toBe(false);
      await expect(
        callback(`${redirect}?code=4/failed-manual-code&state=${state}`),
      ).rejects.toThrow();
    } finally {
      exchange.reject(new Error('Synthetic token exchange failure'));
    }
    expect(await failed).toMatchObject({ loginCode: 'login-failed' });
    const terminal = session.status(first.sessionId);
    expect(terminal).toMatchObject({ state: 'failed', loginCode: 'login-failed' });
    expect(session.completeCode(first.sessionId, '4/failed-manual-code')).toBe(false);
    expect(() => login.submitCode('4/failed-manual-code')).toThrow(DesktopOAuthLoginError);
    await expect(
      callback(`${redirect}?code=4/failed-manual-code&state=${state}`),
    ).rejects.toThrow();
    expect(enroll).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    expect(loadView).not.toHaveBeenCalled();

    const restarted = login.start();
    restarted.catch(() => undefined);
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledTimes(2));
    const fresh = await startSession.mock.results[1].value;
    const freshAuthorization = new URL(openExternal.mock.calls[1][0]);
    const freshRedirect = freshAuthorization.searchParams.get('redirect_uri');
    const freshState = freshAuthorization.searchParams.get('state');
    expect(fresh.sessionId).not.toBe(first.sessionId);
    expect(freshAuthorization.toString()).not.toBe(authorization.toString());
    expect(freshState).toBeTruthy();
    expect(freshState).not.toBe(state);
    expect(session.completeCode(first.sessionId, '4/failed-manual-code')).toBe(false);
    expect(await callback(`${freshRedirect}?code=4/failed-manual-code&state=${state}`)).toBe(400);
    expect(session.status(fresh.sessionId)).toEqual({ state: 'pending' });
    expect(enroll).toHaveBeenCalledOnce();

    expect(await callback(`${freshRedirect}?code=4/fresh-code&state=${freshState}`)).toBe(200);
    await expect(restarted).resolves.toEqual(view);
    expect(session.status(first.sessionId)).toEqual(terminal);
    expect(enroll).toHaveBeenNthCalledWith(1, '4/failed-manual-code', {
      oauthClientKey: 'client-a',
      redirectUri: redirect,
      operation: expect.any(GoogleLoginOperation),
    });
    expect(enroll).toHaveBeenNthCalledWith(2, '4/fresh-code', {
      oauthClientKey: 'client-a',
      redirectUri: freshRedirect,
      operation: expect.any(GoogleLoginOperation),
    });
    expect(enroll).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledOnce();
    expect(loadView).toHaveBeenCalledExactlyOnceWith(view.id);
    await expect(
      callback(`${freshRedirect}?code=4/fresh-code&state=${freshState}`),
    ).rejects.toThrow();
  });

  it('opens a trusted browser URL, keeps the code owner-side, and returns only the account view', async () => {
    let selected = 'client-a';
    vi.spyOn(GoogleAPIService, 'getActiveOAuthClientKey').mockImplementation(() => selected);
    vi.spyOn(GoogleAPIService, 'getAuthUrl').mockImplementation((_key, session) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('redirect_uri', session.redirectUri);
      url.searchParams.set('state', session.state);
      return url.toString();
    });
    const enroll = vi.fn(async () => ({ id: view.id, email: view.email }) as CloudAccount);
    const reload = vi.fn(async () => true);
    const session = new HeadlessOAuthSessionService(enroll, reload);
    sessions.push(session);
    const openExternal = vi.fn(async (_url: string) => {});
    const login = new DesktopOAuthLogin({
      session,
      selectClient: (key) => {
        selected = key ?? 'client-a';
      },
      openExternal,
      loadView: vi.fn(async () => view),
    });

    const result = login.start('client-b');
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    const authorization = new URL(openExternal.mock.calls[0][0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    expect(authorization.hostname).toBe('accounts.google.com');
    expect(await callback(`${redirect}?code=wrong&state=incorrect`)).toBe(400);
    expect(enroll).not.toHaveBeenCalled();

    selected = 'client-a';
    expect(await callback(`${redirect}?code=private-code&state=${state}`)).toBe(200);
    expect(await result).toEqual(view);
    expect(enroll).toHaveBeenCalledExactlyOnceWith('private-code', {
      oauthClientKey: 'client-b',
      redirectUri: redirect,

      operation: expect.any(GoogleLoginOperation),
    });
    expect(reload).toHaveBeenCalledOnce();
    expect(JSON.stringify(view)).not.toMatch(/private-code|access_token|refresh_token/);
  });

  it('cancels a pending session if the browser cannot open', async () => {
    const session = {
      start: vi.fn(async () => ({
        diagnosticId,
        sessionId: 's1',
        authorizationUrl: 'https://accounts.google.com/',
      })),
      status: vi.fn(() => ({ state: 'pending' as const })),
      cancel: vi.fn(async () => {}),
      completeCode: vi.fn(() => true),
      stop: vi.fn(async () => {}),
    };
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal: vi.fn(async () => {
        throw new Error('private browser detail');
      }),
      loadView: vi.fn(),
    });

    await expect(login.start()).rejects.toMatchObject({ loginCode: 'browser-open-failed' });
    expect(session.cancel).toHaveBeenCalledExactlyOnceWith('s1');
  });

  it.each([
    ['Google authorization was denied', 'authorization-denied'],
    ['OAuth login timed out', 'login-timeout'],
    ['OAuth login was cancelled', 'login-cancelled'],
    ['Google account already exists', 'duplicate-account'],
    [UPSTREAM_PROXY_CONFIGURATION_MESSAGE, 'proxy-configuration-invalid'],
    ['private provider details', 'login-failed'],
  ] as const)('maps session failure %s to a value-free code', async (message, loginCode) => {
    const session = {
      start: vi.fn(async () => ({
        diagnosticId,
        sessionId: 's1',
        authorizationUrl: 'https://accounts.google.com/',
      })),
      status: vi.fn(() => ({
        state: 'failed' as const,
        message,
        loginCode,
        diagnostic: loginDiagnostic(loginCode),
      })),
      cancel: vi.fn(async () => {}),
      completeCode: vi.fn(() => true),
      stop: vi.fn(async () => {}),
    };
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal: vi.fn(async () => {}),
      loadView: vi.fn(),
    });

    await expect(login.start()).rejects.toMatchObject({ loginCode });
  });

  it('stops callback admission and rejects a pending login during shutdown', async () => {
    vi.spyOn(GoogleAPIService, 'getActiveOAuthClientKey').mockReturnValue('client-a');
    vi.spyOn(GoogleAPIService, 'getAuthUrl').mockImplementation((_key, session) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('redirect_uri', session.redirectUri);
      url.searchParams.set('state', session.state);
      return url.toString();
    });
    const enroll = vi.fn(async () => ({ id: view.id, email: view.email }) as CloudAccount);
    const session = new HeadlessOAuthSessionService(enroll);
    sessions.push(session);
    const openExternal = vi.fn(async (_url: string) => {});
    const login = new DesktopOAuthLogin({
      session,
      selectClient: vi.fn(),
      openExternal,
      loadView: vi.fn(async () => view),
    });

    const pending = login.start();
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    const authorization = new URL(openExternal.mock.calls[0][0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    await expect(login.start()).rejects.toMatchObject({ loginCode: 'login-active' });
    await login.stop();
    await expect(pending).rejects.toMatchObject({ loginCode: 'login-cancelled' });
    await expect(callback(`${redirect}?code=late&state=${state}`)).rejects.toThrow();
    expect(enroll).not.toHaveBeenCalled();
  });

  it('removes raw provider details from the renderer error contract', () => {
    const error = toDesktopOAuthLoginORPCError(new Error('private-code access_token stack'));
    expect(error).toMatchObject({ data: { loginCode: 'login-failed' } });
    expect(JSON.stringify(error)).not.toMatch(/private-code|access_token|stack/);
    expect(new DesktopOAuthLoginError('duplicate-account').message).not.toContain('private');
  });
});
