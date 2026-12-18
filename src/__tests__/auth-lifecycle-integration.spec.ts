jest.mock('@/services/token-refresh.service', () => ({
    tokenRefreshService: {
        startValidation: jest.fn(),
        stopValidation: jest.fn(),
    },
}));

jest.mock('@/utils/auth-utils', () => ({
    clearAuthData: jest.fn(),
}));

jest.mock('@/external/bot-skeleton/services/api/appId', () => ({
    clearDerivApiInstance: jest.fn(),
}));

jest.mock('@/external/deriv-core', () => ({
    clearAuthInfo: jest.fn(),
    getAuthInfo: jest.fn(() => null),
}));

jest.mock('@/components/shared/utils/storage/storage', () => ({
    removeCookies: jest.fn(),
}));

jest.mock('@/utils/account-helpers', () => ({
    getAccountId: jest.fn(() => null),
    isDemoAccount: jest.fn(() => false),
}));

jest.mock('@/components/shared', () => ({
    isEmptyObject: jest.fn(() => true),
    isMultipliersOnly: jest.fn(() => false),
    isOptionsBlocked: jest.fn(() => false),
    generateOAuthURL: jest.fn(),
}));

jest.mock('@/external/bot-skeleton/utils/observer', () => ({
    observer: {
        register: jest.fn(),
        unregister: jest.fn(),
        getState: jest.fn(() => null),
        setState: jest.fn(),
    },
}));

jest.mock('@/external/bot-skeleton', () => ({
    observer: {
        register: jest.fn(),
        unregister: jest.fn(),
        getState: jest.fn(() => null),
        setState: jest.fn(),
    },
}));

import { tokenRefreshService } from '@/services/token-refresh.service';
import { clearAuthData } from '@/utils/auth-utils';
import { clearDerivApiInstance } from '@/external/bot-skeleton/services/api/appId';
import { clearAuthInfo } from '@/external/deriv-core';
import { removeCookies } from '@/components/shared/utils/storage/storage';
import { observer as globalObserver } from '@/external/bot-skeleton/utils/observer';
import { generateOAuthURL } from '@/components/shared';
import { renderHook } from '@testing-library/react';
import { useInvalidTokenHandler } from '@/hooks/useInvalidTokenHandler';

const mockTokenRefreshService = tokenRefreshService as unknown as {
    startValidation: jest.Mock;
    stopValidation: jest.Mock;
};
const mockRegister = globalObserver.register as jest.Mock;
const mockGenerateOAuthURL = generateOAuthURL as jest.Mock;

function resetState() {
    localStorage.clear();
    sessionStorage.clear();
    jest.clearAllMocks();
}

describe('lifecycle integration - token validation lifecycle', () => {
    beforeEach(() => {
        resetState();
        mockGenerateOAuthURL.mockResolvedValue('https://oauth.example.com/authorize');
    });

    describe('client-store logout stops token validation', () => {
        it('calls tokenRefreshService.stopValidation on logout', async () => {
            const { default: ClientStore } = await import('@/stores/client-store');
            const mockRootStore = {} as any;
            const store = new ClientStore(mockRootStore);

            localStorage.setItem('active_loginid', 'VRT123456');

            await store.logout();

            expect(mockTokenRefreshService.stopValidation).toHaveBeenCalledTimes(1);
        });

        it('clears auth-related storage but preserves unrelated preferences', async () => {
            const { default: ClientStore } = await import('@/stores/client-store');
            const mockRootStore = {} as any;
            const store = new ClientStore(mockRootStore);

            // Set auth-related items
            localStorage.setItem('active_loginid', 'VRT123456');
            localStorage.setItem('accountsList', '[]');
            localStorage.setItem('authToken', 'token');
            localStorage.setItem('clientAccounts', '{}');
            localStorage.setItem('account_type', 'demo');

            // Set unrelated preferences that should be preserved
            localStorage.setItem('theme', 'dark');
            localStorage.setItem('language', 'en');
            localStorage.setItem('chart_type', 'candlestick');

            await store.logout();

            // Auth items cleared
            expect(localStorage.getItem('active_loginid')).toBeNull();
            expect(localStorage.getItem('accountsList')).toBeNull();
            expect(localStorage.getItem('authToken')).toBeNull();
            expect(localStorage.getItem('clientAccounts')).toBeNull();
            expect(localStorage.getItem('account_type')).toBeNull();

            // Unrelated preferences preserved
            expect(localStorage.getItem('theme')).toBe('dark');
            expect(localStorage.getItem('language')).toBe('en');
            expect(localStorage.getItem('chart_type')).toBe('candlestick');
        });
    });

    describe('WebSocket closure stops token validation', () => {
        it('calls tokenRefreshService.stopValidation on onsocketclose', async () => {
            const { api_base } = await import('@/external/bot-skeleton/services/api/api-base');

            api_base.onsocketclose();

            expect(mockTokenRefreshService.stopValidation).toHaveBeenCalledTimes(1);
        });
    });

    describe('WebSocket open starts token validation', () => {
        it('calls tokenRefreshService.startValidation on onsocketopen', async () => {
            const { api_base } = await import('@/external/bot-skeleton/services/api/api-base');

            api_base.onsocketopen();

            expect(mockTokenRefreshService.startValidation).toHaveBeenCalledTimes(1);
        });

        it('startValidation is called on each onsocketopen', async () => {
            const { api_base } = await import('@/external/bot-skeleton/services/api/api-base');

            api_base.onsocketopen();
            api_base.onsocketopen();
            api_base.onsocketopen();

            expect(mockTokenRefreshService.startValidation).toHaveBeenCalledTimes(3);
        });
    });

    describe('reconnection cycle', () => {
        it('stopValidation on close, startValidation on open', async () => {
            const { api_base } = await import('@/external/bot-skeleton/services/api/api-base');

            api_base.onsocketopen();
            api_base.onsocketclose();
            api_base.onsocketopen();

            expect(mockTokenRefreshService.stopValidation).toHaveBeenCalledTimes(1);
            expect(mockTokenRefreshService.startValidation).toHaveBeenCalledTimes(2);
        });
    });
});

describe('security - useInvalidTokenHandler clears only auth-related keys', () => {
    beforeEach(() => {
        resetState();
        mockGenerateOAuthURL.mockResolvedValue('https://oauth.example.com/authorize');
    });

    it('preserves unrelated localStorage and sessionStorage preferences', () => {
        // Set unrelated preferences
        localStorage.setItem('theme', 'dark');
        localStorage.setItem('font_size', '14');
        localStorage.setItem('last_visited_page', '/analysis');
        localStorage.setItem('user_preferences', JSON.stringify({ chart: 'candles' }));

        // Set auth-related items
        localStorage.setItem('active_loginid', 'VRT123456');
        localStorage.setItem('authToken', 'secret_token');
        localStorage.setItem('accountsList', '[]');
        localStorage.setItem('clientAccounts', '{}');
        localStorage.setItem('account_type', 'demo');

        sessionStorage.setItem('auth_info', JSON.stringify({ access_token: 'secret' }));
        sessionStorage.setItem('oauth_csrf_token', 'csrf');
        sessionStorage.setItem('oauth_code_verifier', 'verifier');
        sessionStorage.setItem('deriv_accounts', '[]');
        sessionStorage.setItem('unrelated_pref', 'should_preserve');

        const { result } = renderHook(() => useInvalidTokenHandler());

        const registerCall = mockRegister.mock.calls[0];
        const handler = registerCall[1];

        return handler().then(() => {
            // Auth items cleared
            expect(localStorage.getItem('active_loginid')).toBeNull();
            expect(localStorage.getItem('authToken')).toBeNull();
            expect(localStorage.getItem('accountsList')).toBeNull();
            expect(localStorage.getItem('clientAccounts')).toBeNull();
            expect(localStorage.getItem('account_type')).toBeNull();
            expect(sessionStorage.getItem('auth_info')).toBeNull();
            expect(sessionStorage.getItem('oauth_csrf_token')).toBeNull();
            expect(sessionStorage.getItem('oauth_code_verifier')).toBeNull();
            expect(sessionStorage.getItem('deriv_accounts')).toBeNull();

            // Unrelated preferences preserved
            expect(localStorage.getItem('theme')).toBe('dark');
            expect(localStorage.getItem('font_size')).toBe('14');
            expect(localStorage.getItem('last_visited_page')).toBe('/analysis');
            expect(localStorage.getItem('user_preferences')).toBe(JSON.stringify({ chart: 'candles' }));
            expect(sessionStorage.getItem('unrelated_pref')).toBe('should_preserve');
        });
    });
});
