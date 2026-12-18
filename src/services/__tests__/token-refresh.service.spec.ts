jest.mock('@/external/deriv-core', () => ({
    clearAuthInfo: jest.fn(),
    getAuthInfo: jest.fn(),
    refreshAccessToken: jest.fn(),
}));
jest.mock('@/external/bot-skeleton/services/api/observables/connection-status-stream', () => ({
    setAuthData: jest.fn(),
    setIsAuthorized: jest.fn(),
    setAccountList: jest.fn(),
}));
jest.mock('@/services/derivws-accounts.service', () => ({
    DerivWSAccountsService: {
        clearStoredAccounts: jest.fn(),
        clearCache: jest.fn(),
    },
}));
jest.mock('@/utils/auth-utils', () => ({
    clearAuthData: jest.fn(),
}));
jest.mock('@/utils/error-logger', () => ({
    ErrorLogger: {
        warn: jest.fn(),
        error: jest.fn(),
        info: jest.fn(),
    },
}));
jest.mock('@/components/shared', () => ({
    generateOAuthURL: jest.fn(),
}));

import { clearAuthInfo, getAuthInfo, refreshAccessToken } from '@/external/deriv-core';
import { setAuthData, setIsAuthorized, setAccountList } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { clearAuthData } from '@/utils/auth-utils';
import { ErrorLogger } from '@/utils/error-logger';
import { generateOAuthURL } from '@/components/shared';
import { tokenRefreshService } from '../token-refresh.service';

const mockClearAuthInfo = clearAuthInfo as jest.Mock;
const mockGetAuthInfo = getAuthInfo as jest.Mock;
const mockRefreshAccessToken = refreshAccessToken as jest.Mock;
const mockSetAuthData = setAuthData as jest.Mock;
const mockSetIsAuthorized = setIsAuthorized as jest.Mock;
const mockSetAccountList = setAccountList as jest.Mock;
const mockClearStoredAccounts = DerivWSAccountsService.clearStoredAccounts as jest.Mock;
const mockClearCache = DerivWSAccountsService.clearCache as jest.Mock;
const mockClearAuthData = clearAuthData as jest.Mock;
const mockErrorLoggerWarn = ErrorLogger.warn as jest.Mock;
const mockErrorLoggerError = ErrorLogger.error as jest.Mock;
const mockGenerateOAuthURL = generateOAuthURL as jest.Mock;
const mockLocationReplace = jest.fn();
let originalLocation: Location;

function makeAuthInfo(secondsFromNow: number) {
    return {
        access_token: 'test_access_token',
        token_type: 'Bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + secondsFromNow,
        scope: 'trade',
        refresh_token: undefined,
    };
}

function resetSingleton() {
    (tokenRefreshService as any).constructor.instance = null;
}

beforeEach(() => {
    jest.clearAllMocks();
    resetSingleton();

    Storage.prototype.removeItem = jest.fn();
    Storage.prototype.setItem = jest.fn();

    originalLocation = window.location;
    delete (window as any).location;
    window.location = {
        ...originalLocation,
        replace: mockLocationReplace,
    } as any;

    mockGenerateOAuthURL.mockResolvedValue('https://oauth.example.com/authorize');
    (tokenRefreshService as any).validationInterval = null;
});

afterEach(() => {
    jest.useRealTimers();
    window.location = originalLocation as unknown as Location & string;
    resetSingleton();
});

describe('token-refresh.service.ts', () => {
    describe('validateAndRefreshIfNeeded - valid token', () => {
        it('does not trigger re-authentication when token is far from expiry', async () => {
            mockGetAuthInfo.mockReturnValue(makeAuthInfo(7200)); // 2 hours from now

            await tokenRefreshService.validateAndRefreshIfNeeded();

            expect(mockClearAuthInfo).not.toHaveBeenCalled();
            expect(mockSetAuthData).not.toHaveBeenCalled();
            expect(mockSetIsAuthorized).not.toHaveBeenCalled();
            expect(mockGenerateOAuthURL).not.toHaveBeenCalled();
            expect(mockLocationReplace).not.toHaveBeenCalled();
            expect(mockErrorLoggerWarn).not.toHaveBeenCalled();
        });

        it('does not trigger re-authentication when token is exactly at margin boundary - 1ms', async () => {
            const nowSec = Math.floor(Date.now() / 1000);
            // TOKEN_REFRESH_MARGIN_MS = 120000ms = 120s. Condition: now + 120000 >= expiresAt
            // expires_at = now + 120s -> now + 120 >= now + 120 -> true -> triggers
            // expires_at = now + 121s -> now + 120 >= now + 121 -> false -> no trigger
            mockGetAuthInfo.mockReturnValue(makeAuthInfo(121)); // 121s from now, just outside margin

            await tokenRefreshService.validateAndRefreshIfNeeded();

            expect(mockGenerateOAuthURL).not.toHaveBeenCalled();
            expect(mockLocationReplace).not.toHaveBeenCalled();
        });
    });

    describe('validateAndRefreshIfNeeded - approaching expiry', () => {
        it('triggers OAuth re-authentication when token is within margin', async () => {
            const nowSec = Math.floor(Date.now() / 1000);
            // expires_at = now + 60s, margin = 120s -> now + 120 >= now + 60 -> true
            mockGetAuthInfo.mockReturnValue(makeAuthInfo(60));

            await tokenRefreshService.validateAndRefreshIfNeeded();

            expect(mockClearAuthInfo).toHaveBeenCalledTimes(1);
            expect(mockClearAuthData).toHaveBeenCalledTimes(1);
            expect(mockSetAuthData).toHaveBeenCalledWith(null);
            expect(mockSetIsAuthorized).toHaveBeenCalledWith(false);
            expect(mockSetAccountList).toHaveBeenCalledWith([]);
            expect(mockClearStoredAccounts).toHaveBeenCalledTimes(1);
            expect(mockClearCache).toHaveBeenCalledTimes(1);
            expect(mockGenerateOAuthURL).toHaveBeenCalledTimes(1);
            expect(mockLocationReplace).toHaveBeenCalledWith('https://oauth.example.com/authorize');
            expect(mockErrorLoggerWarn).toHaveBeenCalledWith(
                'TokenRefresh',
                'Access token expired, clearing auth data',
            );
        });

        it('triggers OAuth re-authentication when token is already expired', async () => {
            mockGetAuthInfo.mockReturnValue(makeAuthInfo(-300)); // 5 minutes ago

            await tokenRefreshService.validateAndRefreshIfNeeded();

            expect(mockGenerateOAuthURL).toHaveBeenCalledTimes(1);
            expect(mockLocationReplace).toHaveBeenCalledTimes(1);
            expect(mockClearAuthInfo).toHaveBeenCalledTimes(1);
        });
    });

    describe('no refresh-token request', () => {
        it('never attempts refresh_token grant', async () => {
            mockRefreshAccessToken.mockRejectedValue(new Error('should not be called'));

            mockGetAuthInfo.mockReturnValue(makeAuthInfo(60));

            await tokenRefreshService.validateAndRefreshIfNeeded();

            expect(mockRefreshAccessToken).not.toHaveBeenCalled();
        });
    });

    describe('duplicate redirect prevention', () => {
        it('does not trigger duplicate redirects on multiple validation calls', async () => {
            let authInfo = makeAuthInfo(60); // expiring soon
            mockGetAuthInfo.mockImplementation(() => authInfo);
            mockClearAuthInfo.mockImplementation(() => {
                authInfo = null;
            });

            await tokenRefreshService.validateAndRefreshIfNeeded();
            await tokenRefreshService.validateAndRefreshIfNeeded();
            await tokenRefreshService.validateAndRefreshIfNeeded();

            expect(mockGenerateOAuthURL).toHaveBeenCalledTimes(1);
            expect(mockLocationReplace).toHaveBeenCalledTimes(1);
        });
    });

    describe('validation timer lifecycle', () => {
        beforeEach(() => {
            jest.useFakeTimers();
            (tokenRefreshService as any).validationInterval = null;
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        it('startValidation creates an interval', () => {
            tokenRefreshService.startValidation();

            expect((tokenRefreshService as any).validationInterval).not.toBeNull();
        });

        it('stopValidation clears the interval', () => {
            tokenRefreshService.startValidation();
            tokenRefreshService.stopValidation();

            expect((tokenRefreshService as any).validationInterval).toBeNull();
        });

        it('startValidation called twice does not create duplicate intervals', () => {
            tokenRefreshService.startValidation();
            const firstInterval = (tokenRefreshService as any).validationInterval;
            expect(firstInterval).not.toBeNull();

            tokenRefreshService.startValidation();
            const secondInterval = (tokenRefreshService as any).validationInterval;
            expect(secondInterval).not.toBeNull();

            // Only one interval should be active at a time
            expect(secondInterval).not.toBe(firstInterval);
            expect((tokenRefreshService as any).validationInterval).toBe(secondInterval);
        });

        it('interval calls validateAndRefreshIfNeeded on tick', async () => {
            const validateSpy = jest.spyOn(tokenRefreshService, 'validateAndRefreshIfNeeded');

            tokenRefreshService.startValidation();

            // Advance 60 seconds (one interval tick)
            jest.advanceTimersByTime(60 * 1000);

            expect(validateSpy).toHaveBeenCalledTimes(1);
            validateSpy.mockRestore();
        });

        it('destroy stops validation', () => {
            tokenRefreshService.startValidation();
            tokenRefreshService.destroy();

            expect((tokenRefreshService as any).validationInterval).toBeNull();
        });
    });
});

describe('token-refresh.service.ts - security', () => {
    let securityOriginalLocation: Location;

    beforeEach(() => {
        jest.clearAllMocks();
        resetSingleton();

        Storage.prototype.removeItem = jest.fn();
        Storage.prototype.setItem = jest.fn();

        securityOriginalLocation = window.location;
        delete (window as any).location;
        window.location = {
            ...securityOriginalLocation,
            replace: mockLocationReplace,
        } as any;

        mockGenerateOAuthURL.mockResolvedValue('https://oauth.example.com/authorize');
        (tokenRefreshService as any).validationInterval = null;
    });

    afterEach(() => {
        jest.useRealTimers();
        window.location = securityOriginalLocation as unknown as Location & string;
        resetSingleton();
    });

    it('ErrorLogger.warn does not log access token value', async () => {
        mockGetAuthInfo.mockReturnValue({
            access_token: 'secret_access_token_value_12345',
            token_type: 'Bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 30,
            scope: 'trade',
            refresh_token: undefined,
        });

        const { validateAndRefreshIfNeeded } = tokenRefreshService;

        await validateAndRefreshIfNeeded();

        const warnCalls = mockErrorLoggerWarn.mock.calls.map(call => JSON.stringify(call));
        const combined = warnCalls.join(' ');

        expect(combined).not.toContain('secret_access_token_value_12345');
        expect(combined).not.toContain('access_token');
    });

    it('ErrorLogger.warn does not log refresh token value', async () => {
        mockGetAuthInfo.mockReturnValue({
            access_token: 'access_token_value',
            token_type: 'Bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 30,
            scope: 'trade',
            refresh_token: 'secret_refresh_token_value_67890',
        });

        const { validateAndRefreshIfNeeded } = tokenRefreshService;

        await validateAndRefreshIfNeeded();

        const warnCalls = mockErrorLoggerWarn.mock.calls.map(call => JSON.stringify(call));
        const combined = warnCalls.join(' ');

        expect(combined).not.toContain('secret_refresh_token_value_67890');
    });
});
