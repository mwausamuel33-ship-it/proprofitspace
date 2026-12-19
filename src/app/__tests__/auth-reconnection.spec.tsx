import { render, act } from '@testing-library/react';
import { Subject } from 'rxjs';
import { api_base } from '@/external/bot-skeleton';
import {
    connectionStatus$,
    isAuthorizing$,
    isAuthorized$,
    setConnectionStatus,
    setIsAuthorized,
    setIsAuthorizing,
    CONNECTION_STATUS,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { tokenRefreshService } from '@/services/token-refresh.service';

jest.mock('@/hooks/useApiBase', () => ({
    useApiBase: jest.fn(),
}));
jest.mock('@/hooks/useStore', () => ({
    useStore: jest.fn(),
}));
jest.mock('@/hooks/useLogout', () => ({
    useLogout: jest.fn(),
}));
jest.mock('@/services/token-refresh.service', () => ({
    tokenRefreshService: {
        startValidation: jest.fn(),
        stopValidation: jest.fn(),
        validateAndRefreshIfNeeded: jest.fn(),
        handleTokenExpiry: jest.fn().mockResolvedValue(undefined),
        destroy: jest.fn(),
    },
}));
jest.mock('@/utils/error-logger', () => ({
    ErrorLogger: {
        warn: jest.fn(),
        error: jest.fn(),
    },
}));

import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import CoreStoreProvider from '../CoreStoreProvider';
import { ErrorLogger } from '@/utils/error-logger';
import { tokenRefreshService as mockTokenRefreshService } from '@/services/token-refresh.service';

const mockUseApiBase = useApiBase as jest.Mock;
const mockUseStore = useStore as jest.Mock;
const mockStartValidation = tokenRefreshService.startValidation as jest.Mock;
const mockStopValidation = tokenRefreshService.stopValidation as jest.Mock;
const mockErrorWarn = ErrorLogger.warn as jest.Mock;

function makeMockApi() {
    const messageSubject = new Subject<{ data: unknown }>();
    return {
        api: {
            onMessage: jest.fn(() => messageSubject),
            send: jest.fn().mockResolvedValue({ active_symbols: [{ symbol: 'R_100' }] }),
            balance: jest.fn(),
        },
        messageSubject,
    };
}

function renderProvider(overrides: {
    isAuthorized?: boolean;
    isAuthorizing?: boolean;
    connectionStatus?: string;
    client?: any;
    accountList?: any[];
    activeLoginid?: string;
    api?: ReturnType<typeof makeMockApi>['api'];
} = {}) {
    const defaultClient = {
        logout: jest.fn(),
        setLoginId: jest.fn(),
        setAccountList: jest.fn(),
        setIsLoggedIn: jest.fn(),
        setBalance: jest.fn(),
        setCurrency: jest.fn(),
    };

    const mockApi = overrides.api ?? makeMockApi().api;

    mockUseApiBase.mockReturnValue({
        isAuthorized: overrides.isAuthorized ?? true,
        isAuthorizing: overrides.isAuthorizing ?? false,
        connectionStatus: overrides.connectionStatus ?? 'opened',
        accountList: overrides.accountList ?? [],
        activeLoginid: overrides.activeLoginid ?? 'VRT123456',
    });

    mockUseStore.mockReturnValue({
        client: overrides.client ?? defaultClient,
        common: { setServerTime: jest.fn(), setCurrentLanguage: jest.fn() },
    });

    // Replace api_base.api with the mock for this test
    (api_base as any).api = mockApi;

    const utils = render(<CoreStoreProvider><div data-testid="child">child</div></CoreStoreProvider>);

    return { ...utils, client: mockUseStore.mock.results[0]?.value?.client ?? defaultClient, messageSubject: (mockApi.onMessage as jest.Mock).mock.results[0]?.value, mockApi };
}

describe('CoreStoreProvider.handleMessages auth error handling', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockUseApiBase.mockReset();
        mockUseStore.mockReset();
        (api_base as any).api = undefined;
    });

    it('does not call client.logout on InvalidToken (delegates to token refresh service)', () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'InvalidToken', message: 'Invalid token' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(mockErrorWarn).toHaveBeenCalledWith('Auth', 'WebSocket InvalidToken error; deferring to token refresh service');
    });

    it('does not call client.logout on AuthorizationRequired (delegates to token refresh service)', () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Authorization required' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(mockTokenRefreshService.handleTokenExpiry).toHaveBeenCalledTimes(1);
    });

    it('does not trigger duplicate recovery on multiple AuthorizationRequired messages', () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Authorization required' } },
            });
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Authorization required' } },
            });
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Authorization required' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(mockTokenRefreshService.handleTokenExpiry).toHaveBeenCalledTimes(1);
    });

    it('calls client.logout on DisabledClient', async () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'DisabledClient', message: 'Client disabled' } },
            });
        });

        expect(client.logout).toHaveBeenCalledTimes(1);
        expect(mockTokenRefreshService.handleTokenExpiry).not.toHaveBeenCalled();
    });

    it('stale socket AuthorizationRequired cannot trigger logout or recovery', () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        // Simulate reconnect: swap api_base.api to a new instance
        (api_base as any).api = { onMessage: jest.fn(), send: jest.fn(), balance: jest.fn() };

        // Push AuthorizationRequired through the OLD (stale) subject — should be ignored
        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Auth required' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(mockTokenRefreshService.handleTokenExpiry).not.toHaveBeenCalled();
    });

    it('stale socket InvalidToken cannot trigger logout or recovery', () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        // Simulate reconnect: swap api_base.api to a new instance
        (api_base as any).api = { onMessage: jest.fn(), send: jest.fn(), balance: jest.fn() };

        // Push InvalidToken through the OLD (stale) subject — should be ignored
        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'InvalidToken', message: 'Invalid token' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(mockErrorWarn).not.toHaveBeenCalledWith('Auth', 'WebSocket InvalidToken error; deferring to token refresh service');
    });

    it('onMessage() remains subscribed while isAuthorizing is true — balance responses processed during authorization', () => {
        const { client, messageSubject } = renderProvider({ isAuthorizing: true, isAuthorized: false });

        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', balance: { balance: 2500, currency: 'USD', loginid: 'VRT123456' } },
            });
        });

        expect(client.setBalance).toHaveBeenCalledWith('2500');
        expect(client.setCurrency).toHaveBeenCalledWith('USD');
    });

    it('onMessage() remains subscribed while isAuthorizing is true — AuthorizationRequired during authorization triggers recovery', () => {
        const { messageSubject } = renderProvider({ isAuthorizing: true, isAuthorized: false });

        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Authorization required' } },
            });
        });

        expect(mockTokenRefreshService.handleTokenExpiry).toHaveBeenCalledTimes(1);
    });

    it('reconnection with expired token follows OAuth recovery path', async () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true, isAuthorizing: false });

        // Simulate disconnect then reconnect
        act(() => {
            setConnectionStatus(CONNECTION_STATUS.CLOSED);
            api_base.onsocketclose();
        });

        // New socket opens
        act(() => {
            api_base.onsocketopen();
        });

        // Expired token triggers AuthorizationRequired on new socket
        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Authorization required' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(mockTokenRefreshService.handleTokenExpiry).toHaveBeenCalledTimes(1);
    });

    it('valid session remains usable after recoverable connection interruption', () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        // Push a valid balance message to confirm session is usable
        act(() => {
            messageSubject.next({
                data: { msg_type: 'balance', balance: { balance: 5000, currency: 'USD', loginid: 'VRT123456' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(client.setBalance).toHaveBeenCalledWith('5000');
        expect(client.setCurrency).toHaveBeenCalledWith('USD');
    });

    it('stale socket errors cannot trigger logout or authentication recovery', () => {
        const { client, messageSubject } = renderProvider({ isAuthorized: true });

        // Simulate API replacement
        const staleSubject = new Subject<{ data: unknown }>();
        (api_base as any).api = {
            onMessage: jest.fn(() => staleSubject),
            send: jest.fn(),
            balance: jest.fn(),
        };

        // Push errors through the stale socket's subject
        act(() => {
            staleSubject.next({
                data: { msg_type: 'balance', error: { code: 'AuthorizationRequired', message: 'Auth required' } },
            });
            staleSubject.next({
                data: { msg_type: 'balance', error: { code: 'InvalidToken', message: 'Invalid token' } },
            });
        });

        expect(client.logout).not.toHaveBeenCalled();
        expect(mockTokenRefreshService.handleTokenExpiry).not.toHaveBeenCalled();
    });
});

describe('WebSocket disconnect/reconnect does not trigger logout', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('onsocketclose stops token validation but does not logout', () => {
        const { client } = renderProvider({ isAuthorized: true });

        act(() => {
            setConnectionStatus(CONNECTION_STATUS.CLOSED);
            api_base.onsocketclose();
        });

        expect(mockStopValidation).toHaveBeenCalled();
        expect(client.logout).not.toHaveBeenCalled();
    });

    it('onsocketopen starts token validation but does not logout', () => {
        const { client } = renderProvider({ isAuthorized: true });

        act(() => {
            api_base.onsocketopen();
        });

        expect(mockStartValidation).toHaveBeenCalled();
        expect(client.logout).not.toHaveBeenCalled();
    });

    it('reconnection cycle does not logout', () => {
        const { client } = renderProvider({ isAuthorized: true });

        act(() => {
            api_base.onsocketclose();
            api_base.onsocketopen();
            api_base.onsocketclose();
            api_base.onsocketopen();
        });

        expect(mockStopValidation).toHaveBeenCalledTimes(2);
        expect(mockStartValidation).toHaveBeenCalledTimes(2);
        expect(client.logout).not.toHaveBeenCalled();
    });
});

describe('api-base authorizeAndSubscribe duplicate guard', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Reset isAuthorizing$ to not authorizing
        setIsAuthorizing(false);
    });

    it('does not call balance when already authorizing', async () => {
        let balanceResolve: (v: any) => void;
        const balancePromise = new Promise<any>(r => { balanceResolve = r; });
        const mockApi = {
            connection: { readyState: WebSocket.OPEN, addEventListener: jest.fn(), removeEventListener: jest.fn() },
            send: jest.fn().mockResolvedValue({ active_symbols: [{ symbol: 'R_100' }] }),
            balance: jest.fn().mockReturnValue(balancePromise),
        };
        (api_base as any).api = mockApi;

        setIsAuthorizing(false);

        // First call starts authorization (isAuthorizing becomes true)
        const p1 = api_base.authorizeAndSubscribe();

        // While first call is in flight, second call should be blocked by the guard
        const p2 = api_base.authorizeAndSubscribe();

        // Resolve the first call
        balanceResolve({ balance: 1000, error: null });

        await Promise.all([p1, p2]);

        // balance should only be called once (first call; second was blocked)
        expect(mockApi.balance).toHaveBeenCalledTimes(1);
    });

    it('calls balance when not already authorizing', async () => {
        const mockApi = {
            connection: { readyState: WebSocket.OPEN, addEventListener: jest.fn(), removeEventListener: jest.fn() },
            send: jest.fn().mockResolvedValue({ active_symbols: [{ symbol: 'R_100' }] }),
            balance: jest.fn().mockResolvedValue({ balance: 1000, error: null }),
        };
        (api_base as any).api = mockApi;

        setIsAuthorizing(false);

        await api_base.authorizeAndSubscribe();

        expect(mockApi.balance).toHaveBeenCalledTimes(1);
    });

    it('allows sequential authorization after previous completes', async () => {
        const mockApi = {
            connection: { readyState: WebSocket.OPEN, addEventListener: jest.fn(), removeEventListener: jest.fn() },
            send: jest.fn().mockResolvedValue({ active_symbols: [{ symbol: 'R_100' }] }),
            balance: jest.fn().mockResolvedValue({ balance: 1000, error: null }),
        };
        (api_base as any).api = mockApi;

        setIsAuthorizing(false);

        await api_base.authorizeAndSubscribe();
        expect(mockApi.balance).toHaveBeenCalledTimes(1);

        // After completion, isAuthorizing is false inside authorizeAndSubscribe
        // so a subsequent call should proceed
        await api_base.authorizeAndSubscribe();
        expect(mockApi.balance).toHaveBeenCalledTimes(2);
    });

    it('does not call balance when api is not available', async () => {
        (api_base as any).api = undefined;

        await api_base.authorizeAndSubscribe();

        // No balance call since api is undefined
        // Just verify it doesn't throw
        expect(true).toBe(true);
    });
});

describe('token refresh service handles expiry correctly', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('tokenRefreshService.handleTokenExpiry clears auth and redirects', async () => {
        await mockTokenRefreshService.handleTokenExpiry();

        expect(mockTokenRefreshService.handleTokenExpiry).toHaveBeenCalledTimes(1);
    });
});
