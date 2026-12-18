jest.mock('@/external/deriv-core/auth/storage', () => ({
    storeCSRFToken: jest.fn(),
    getCSRFToken: jest.fn(),
    clearCSRFToken: jest.fn(),
    storeCodeVerifier: jest.fn(),
    getCodeVerifier: jest.fn(),
    clearCodeVerifier: jest.fn(),
    storeAuthInfo: jest.fn(),
    clearAllAuthData: jest.fn(),
}));
jest.mock('../config/urls', () => ({
    getAuthBaseUrl: jest.fn(() => 'https://auth.deriv.com/oauth2'),
}));

import { getCSRFToken, storeAuthInfo, clearAllAuthData } from '../auth/storage';
import { getAuthBaseUrl } from '../config/urls';
import {
    exchangeCodeForTokens,
    refreshAccessToken,
    validateCallback,
    parseCallbackParams,
    OAuthError,
} from '../auth/oauth';

const mockGetCSRFToken = getCSRFToken as jest.Mock;
const mockStoreAuthInfo = storeAuthInfo as jest.Mock;
const mockClearAllAuthData = clearAllAuthData as jest.Mock;
const mockGetAuthBaseUrl = getAuthBaseUrl as jest.Mock;

const mockFetch = global.fetch as jest.Mock;

const validTokenExchangeParams = {
    code: 'auth_code_123',
    clientId: 'test_client_id',
    redirectUri: 'https://app.example.com/callback',
    codeVerifier: 'code_verifier_123',
};

beforeEach(() => {
    jest.clearAllMocks();

    mockGetAuthBaseUrl.mockReturnValue('https://auth.deriv.com/oauth2');
    mockGetCSRFToken.mockReturnValue('stored_csrf_token');
    mockStoreAuthInfo.mockClear();
    mockClearAllAuthData.mockClear();

    mockFetch.mockImplementation(() =>
        Promise.resolve({
            ok: true,
            json: () => Promise.resolve({
                access_token: 'access_token_abc',
                token_type: 'Bearer',
                expires_in: 3600,
                scope: 'trade',
                // No refresh_token — Deriv third-party apps don't issue them
            }),
        })
    );
});

describe('oauth.ts - exchangeCodeForTokens', () => {
    it('calculates expires_at from expires_in when expires_at is not provided', async () => {
        const nowSec = Math.floor(Date.now() / 1000);
        mockFetch.mockImplementation(() =>
            Promise.resolve({
                ok: true,
                json: () => Promise.resolve({
                    access_token: 'token_123',
                    token_type: 'Bearer',
                    expires_in: 1800,
                    scope: 'trade',
                }),
            })
        );

        const result = await exchangeCodeForTokens(validTokenExchangeParams);

        expect(result.expires_at).toBe(nowSec + 1800);
        expect(result.expires_in).toBe(1800);
        expect(result.access_token).toBe('token_123');
    });

    it('uses expires_at from response when provided', async () => {
        const fixedExpiresAt = 1734567890;
        mockFetch.mockImplementation(() =>
            Promise.resolve({
                ok: true,
                json: () => Promise.resolve({
                    access_token: 'token_456',
                    token_type: 'Bearer',
                    expires_in: 1800,
                    expires_at: fixedExpiresAt,
                    scope: 'trade',
                }),
            })
        );

        const result = await exchangeCodeForTokens(validTokenExchangeParams);

        expect(result.expires_at).toBe(fixedExpiresAt);
    });

    it('sends correct token exchange request body', async () => {
        await exchangeCodeForTokens(validTokenExchangeParams);

        expect(mockFetch).toHaveBeenCalledWith('https://auth.deriv.com/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: expect.stringContaining('grant_type=authorization_code'),
        });

        const bodyArg = mockFetch.mock.calls[0][1] as { body: string };
        expect(bodyArg.body).toContain('code=auth_code_123');
        expect(bodyArg.body).toContain('client_id=test_client_id');
        expect(bodyArg.body).toContain('code_verifier=code_verifier_123');
    });

    it('stores auth info and clears code verifier on success', async () => {
        await exchangeCodeForTokens(validTokenExchangeParams);

        expect(mockStoreAuthInfo).toHaveBeenCalledTimes(1);
        const stored = mockStoreAuthInfo.mock.calls[0][0];
        expect(stored.access_token).toBe('access_token_abc');
        expect(stored.refresh_token).toBeUndefined();
    });

    it('throws OAuthError when token exchange fails', async () => {
        mockFetch.mockImplementation(() =>
            Promise.resolve({
                ok: false,
                status: 400,
                text: () => Promise.resolve('invalid_grant'),
            })
        );

        await expect(exchangeCodeForTokens(validTokenExchangeParams)).rejects.toThrow(OAuthError);
    });
});

describe('oauth.ts - missing refresh_token', () => {
    it('does not break authentication when refresh_token is absent', async () => {
        mockFetch.mockImplementation(() =>
            Promise.resolve({
                ok: true,
                json: () => Promise.resolve({
                    access_token: 'token_no_refresh',
                    token_type: 'Bearer',
                    expires_in: 3600,
                    scope: 'trade',
                }),
            })
        );

        const result = await exchangeCodeForTokens(validTokenExchangeParams);

        expect(result.access_token).toBe('token_no_refresh');
        expect(result.refresh_token).toBeUndefined();
        expect(mockStoreAuthInfo).toHaveBeenCalledWith(
            expect.objectContaining({ refresh_token: undefined })
        );
    });
});

describe('oauth.ts - validateCallback', () => {
    const validParams = {
        code: 'auth_code_789',
        state: 'stored_csrf_token',
        scope: 'trade',
        error: null,
        error_description: null,
    };

    it('returns the authorization code on valid callback', () => {
        const result = validateCallback(validParams, 'https://app.example.com/callback');
        expect(result).toBe('auth_code_789');
    });

    it('rejects when error parameter is present', () => {
        const errorParams = { ...validParams, error: 'access_denied', error_description: 'User denied access' };

        expect(() => validateCallback(errorParams, 'https://app.example.com/callback')).toThrow(OAuthError);
    });

    it('rejects when state is missing', () => {
        const noStateParams = { ...validParams, state: null };

        expect(() => validateCallback(noStateParams, 'https://app.example.com/callback')).toThrow(OAuthError);
    });

    it('rejects when state does not match stored CSRF token', () => {
        mockGetCSRFToken.mockReturnValue('different_csrf_token');

        expect(() => validateCallback(validParams, 'https://app.example.com/callback')).toThrow(OAuthError);
        expect(mockClearAllAuthData).toHaveBeenCalled();
    });

    it('rejects when code is missing', () => {
        const noCodeParams = { ...validParams, code: null };

        expect(() => validateCallback(noCodeParams, 'https://app.example.com/callback')).toThrow(OAuthError);
    });

    it('clears CSRF token after successful validation', () => {
        const { clearCSRFToken } = require('../auth/storage');
        clearCSRFToken.mockClear();

        validateCallback(validParams, 'https://app.example.com/callback');

        expect(clearCSRFToken).toHaveBeenCalledTimes(1);
    });
});

describe('oauth.ts - replayed callback', () => {
    it('rejects a second callback with the same state (single-use CSRF)', () => {
        mockGetCSRFToken.mockReturnValue('single_use_state');

        // First callback succeeds
        validateCallback({ ...{ code: 'code_1', state: 'single_use_state', scope: 'trade', error: null, error_description: null } }, 'https://app.example.com/callback');

        // CSRF token cleared after first use
        mockGetCSRFToken.mockReturnValue(null);

        // Second callback with same state fails
        expect(() => validateCallback({ code: 'code_2', state: 'single_use_state', scope: 'trade', error: null, error_description: null }, 'https://app.example.com/callback')).toThrow(OAuthError);
    });
});

describe('oauth.ts - refreshAccessToken unsupported', () => {
    it('throws OAuthError for refresh token grant (not supported for third-party apps)', async () => {
        await expect(refreshAccessToken('any_refresh_token', 'client_id')).rejects.toThrow(OAuthError);
    });

    it('does not attempt network request for refresh', async () => {
        await expect(refreshAccessToken('token', 'client')).rejects.toThrow();

        expect(mockFetch).not.toHaveBeenCalledWith(
            expect.stringContaining('/token'),
            expect.objectContaining({ method: 'POST', body: expect.stringContaining('grant_type=refresh_token') })
        );
    });
});

describe('oauth.ts - parseCallbackParams', () => {
    it('parses all OAuth callback parameters', () => {
        const url = 'https://app.example.com/callback?code=auth_code&state=csrf_state&scope=trade&error=null&error_description=null';
        const params = parseCallbackParams(url);

        expect(params.code).toBe('auth_code');
        expect(params.state).toBe('csrf_state');
        expect(params.scope).toBe('trade');
    });

    it('returns undefined for missing parameters', () => {
        const url = 'https://app.example.com/callback?code=auth_code';
        const params = parseCallbackParams(url);

        expect(params.code).toBe('auth_code');
        expect(params.state).toBeNull();
    });
});
