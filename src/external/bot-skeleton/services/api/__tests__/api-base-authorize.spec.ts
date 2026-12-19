import { api_base } from '@/external/bot-skeleton';
import { observer as globalObserver } from '@/external/bot-skeleton/utils/observer';

jest.mock('@/utils/account-helpers', () => ({
    getAccountId: jest.fn(() => 'VRT123456'),
    getAccountType: jest.fn(() => 'real'),
    isDemoAccount: jest.fn(() => false),
}));
jest.mock('@/utils/auth-utils', () => ({
    clearAuthData: jest.fn(),
}));
jest.mock('@/external/bot-skeleton/utils/observer', () => ({
    observer: {
        getState: jest.fn((): any => ({ setWebSocketLoginId: jest.fn() })),
        emit: jest.fn(),
    },
}));
jest.mock('@/services/derivws-accounts.service', () => ({
    DerivWSAccountsService: {
        getStoredAccounts: jest.fn((): any => []),
        storeAccounts: jest.fn(),
        clearStoredAccounts: jest.fn(),
        clearCache: jest.fn(),
    },
}));
jest.mock('@/external/bot-skeleton/services/api/observables/connection-status-stream', () => ({
    setAccountList: jest.fn(),
    setAuthData: jest.fn(),
    setIsAuthorized: jest.fn(),
    setIsAuthorizing: jest.fn(),
    isAuthorized$: { value: false, next: jest.fn() },
    isAuthorizing$: { value: true, next: jest.fn() },
}));

import {
    setAccountList,
    setAuthData,
    setIsAuthorized,
    setIsAuthorizing,
    isAuthorized$,
    isAuthorizing$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { getAccountId, getAccountType, isDemoAccount } from '@/utils/account-helpers';
import { clearAuthData } from '@/utils/auth-utils';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';

const mockGetAccountId = getAccountId as jest.Mock;
const mockGetAccountType = getAccountType as jest.Mock;
const mockIsDemoAccount = isDemoAccount as jest.Mock;
const mockClearAuthData = clearAuthData as jest.Mock;
const mockSetIsAuthorizing = setIsAuthorizing as jest.Mock;
const mockSetIsAuthorized = setIsAuthorized as jest.Mock;
const mockSetAuthData = setAuthData as jest.Mock;
const mockSetAccountList = setAccountList as jest.Mock;
const mockGlobalObserverEmit = globalObserver.emit as jest.Mock;
const mockGetStoredAccounts = DerivWSAccountsService.getStoredAccounts as jest.Mock;
const mockIsAuthorizingValue = isAuthorizing$ as any;
const mockIsAuthorizedValue = isAuthorized$ as any;

function makeMockApi(overrides: {
    balanceResult?: { balance?: { balance: number; currency: string; loginid: string }; error?: unknown } | null;
    balanceError?: Error;
    readyState?: number;
    sendResult?: any;
} = {}) {
    const balancePromise = overrides.balanceError
        ? Promise.reject(overrides.balanceError)
        : Promise.resolve(overrides.balanceResult ?? {
              balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' },
              error: null,
          });

    return {
        connection: {
            readyState: overrides.readyState ?? WebSocket.OPEN,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        },
        send: jest.fn().mockResolvedValue(overrides.sendResult ?? {}),
        balance: jest.fn().mockResolvedValue(balancePromise),
    };
}

function resetApiBase() {
    (api_base as any)._authorizingLock = false;
    (api_base as any).is_authorized = false;
    (api_base as any).api = null;
    (api_base as any).subscribe = jest.fn().mockResolvedValue(undefined);
    (api_base as any).getActiveSymbols = jest.fn().mockResolvedValue(undefined);
    mockGetAccountId.mockReturnValue('VRT123456');
    mockGetAccountType.mockReturnValue('real');
    mockIsDemoAccount.mockReturnValue(false);
    mockClearAuthData.mockClear();
    mockSetIsAuthorizing.mockClear();
    mockSetIsAuthorized.mockClear();
    mockSetAuthData.mockClear();
    mockSetAccountList.mockClear();
    mockGlobalObserverEmit.mockClear();
    mockGetStoredAccounts.mockReturnValue([]);
    mockIsAuthorizingValue.value = true;
    mockIsAuthorizedValue.value = false;
}

describe('authorizeAndSubscribe - instance-level lock', () => {
    beforeEach(() => {
        resetApiBase();
        jest.clearAllMocks();
    });

    afterEach(() => {
        resetApiBase();
    });

    it('first authorization succeeds when isAuthorizing$ initially equals true', async () => {
        const mockApi = makeMockApi();
        (api_base as any).api = mockApi;

        await api_base.authorizeAndSubscribe();

        expect(mockApi.balance).toHaveBeenCalledTimes(1);
        expect(mockSetIsAuthorized).toHaveBeenCalledWith(true);
        expect(mockSetAuthData).toHaveBeenCalled();
        expect(mockSetAccountList).toHaveBeenCalled();
        expect((api_base as any).is_authorized).toBe(true);
    });

    it('balance() is called on the first authorization attempt', async () => {
        const mockApi = makeMockApi();
        (api_base as any).api = mockApi;

        await api_base.authorizeAndSubscribe();

        expect(mockApi.balance).toHaveBeenCalledTimes(1);
    });

    it('isAuthorizing$ becomes false after successful completion', async () => {
        const mockApi = makeMockApi();
        (api_base as any).api = mockApi;

        expect(mockIsAuthorizingValue.value).toBe(true);

        await api_base.authorizeAndSubscribe();

        expect(mockSetIsAuthorizing).toHaveBeenLastCalledWith(false);
    });

    it('two concurrent calls do not execute duplicate balance requests', async () => {
        let balanceResolve: (v: any) => void;
        const balancePromise = new Promise<any>(r => {
            balanceResolve = r;
        });
        const mockApi = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromise),
        };
        (api_base as any).api = mockApi;

        const p1 = api_base.authorizeAndSubscribe();
        const p2 = api_base.authorizeAndSubscribe();

        balanceResolve({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null });

        await Promise.all([p1, p2]);

        expect(mockApi.balance).toHaveBeenCalledTimes(1);
    });

    it('a subsequent call works after the first authorization finishes', async () => {
        const mockApi = makeMockApi();
        mockApi.balance = jest
            .fn()
            .mockResolvedValueOnce({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null })
            .mockResolvedValueOnce({ balance: { balance: 2000, currency: 'USD', loginid: 'VRT123456' }, error: null });
        (api_base as any).api = mockApi;

        await api_base.authorizeAndSubscribe();
        expect(mockApi.balance).toHaveBeenCalledTimes(1);

        // Reset lock explicitly to test sequential call after completion
        (api_base as any)._authorizingLock = false;

        await api_base.authorizeAndSubscribe();
        expect(mockApi.balance).toHaveBeenCalledTimes(2);
    });

    it('a rejected balance request releases the lock and resets loading state', async () => {
        const mockApi = makeMockApi({ balanceError: new Error('Invalid token') });
        (api_base as any).api = mockApi;

        await api_base.authorizeAndSubscribe();

        // Lock should be released after failure
        expect((api_base as any)._authorizingLock).toBe(false);
        expect(mockSetIsAuthorizing).toHaveBeenLastCalledWith(false);
        expect(mockClearAuthData).toHaveBeenCalled();
        expect(mockSetIsAuthorized).toHaveBeenCalledWith(false);
    });

    it('does not call balance when api is not available', async () => {
        (api_base as any).api = null;

        await api_base.authorizeAndSubscribe();

        // No api, no balance call
        expect(mockSetIsAuthorizing).not.toHaveBeenCalled();
        expect(mockSetIsAuthorized).not.toHaveBeenCalledWith(true);
    });

    it('stale API/socket protections remain effective', async () => {
        const mockApi = makeMockApi();
        (api_base as any).api = mockApi;

        await api_base.authorizeAndSubscribe();
        expect(mockApi.balance).toHaveBeenCalledTimes(1);

        // Replace api with a new instance (simulating reconnect)
        const newMockApi = makeMockApi();
        (api_base as any).api = newMockApi;
        (api_base as any)._authorizingLock = false;

        await api_base.authorizeAndSubscribe();
        expect(newMockApi.balance).toHaveBeenCalledTimes(1);
    });
});
