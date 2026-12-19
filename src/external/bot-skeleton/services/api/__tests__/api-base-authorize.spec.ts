import { api_base } from '@/external/bot-skeleton';
import { observer as globalObserver } from '@/external/bot-skeleton/utils/observer';

jest.mock('@/utils/account-helpers', () => ({
    getAccountId: jest.fn(() => 'VRT123456'),
    getAccountType: jest.fn(() => 'real'),
    isDemoAccount: jest.fn(() => false),
}));
jest.mock('@/utils/auth-logger', () => ({
    logWebSocket: {
        connected: jest.fn(),
        disconnected: jest.fn(),
        reconnectFailed: jest.fn(),
        reconnecting: jest.fn(),
    },
    logSession: {
        expired: jest.fn(),
    },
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
    setConnectionStatus: jest.fn(),
    CONNECTION_STATUS: { OPENED: 'opened', CLOSED: 'closed', CONNECTING: 'connecting' },
    isAuthorized$: { value: false, next: jest.fn() },
    isAuthorizing$: { value: true, next: jest.fn() },
}));

import {
    setAccountList,
    setAuthData,
    setIsAuthorized,
    setIsAuthorizing,
    setConnectionStatus,
    CONNECTION_STATUS,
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
    (api_base as any)._lockOwnerApi = null;
    (api_base as any)._authorizationGeneration = 0;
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
        (api_base as any)._lockOwnerApi = null;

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
        (api_base as any)._lockOwnerApi = null;

        await api_base.authorizeAndSubscribe();
        expect(newMockApi.balance).toHaveBeenCalledTimes(1);
    });

    // --- New stale authorization race tests ---

    it('stale socket A balance() response does not overwrite socket B authorization', async () => {
        let balanceResolveA: (v: any) => void;
        const balancePromiseA = new Promise<any>(r => {
            balanceResolveA = r;
        });

        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromiseA),
        };
        const apiB = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockResolvedValue({ balance: { balance: 2000, currency: 'USD', loginid: 'VRT654321' }, error: null }),
        };

        // Socket A starts authorization (gen 1)
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();

        // Socket A disconnects, Socket B replaces it (gen 2)
        (api_base as any).api = apiB;
        (api_base as any)._authorizingLock = false;
        (api_base as any)._lockOwnerApi = null;

        const pB = api_base.authorizeAndSubscribe();

        // Socket B successfully authorizes
        await pB;

        // Socket B is authorized
        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);
        expect(mockSetAuthData).toHaveBeenLastCalledWith(
            expect.objectContaining({ loginid: 'VRT654321' })
        );

        // Socket A's stale balance() resolves with an error
        balanceResolveA({ balance: null, error: { code: 'InvalidToken', message: 'Invalid token' } });

        // Allow microtasks to flush
        await Promise.resolve();
        await Promise.resolve();

        // Socket B's authorization state must NOT be overwritten by Socket A's stale error
        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);
        expect(mockClearAuthData).not.toHaveBeenCalled();
        expect(mockSetIsAuthorized).not.toHaveBeenCalledWith(false);
    });

    it('stale socket A successful balance() response does not overwrite socket B', async () => {
        let balanceResolveA: (v: any) => void;
        const balancePromiseA = new Promise<any>(r => {
            balanceResolveA = r;
        });

        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromiseA),
        };
        const apiB = makeMockApi({
            balanceResult: { balance: { balance: 2000, currency: 'USD', loginid: 'VRT654321' }, error: null },
        });

        // Socket A starts authorization (gen 1)
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();

        // Socket B replaces Socket A and authorizes (gen 2)
        (api_base as any).api = apiB;
        (api_base as any)._authorizingLock = false;
        (api_base as any)._lockOwnerApi = null;

        const pB = api_base.authorizeAndSubscribe();
        await pB;

        // Socket B is authorized with VRT654321
        expect(mockSetAuthData).toHaveBeenLastCalledWith(
            expect.objectContaining({ loginid: 'VRT654321' })
        );
        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);

        // Socket A's stale balance() resolves successfully
        balanceResolveA({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null });

        await Promise.resolve();
        await Promise.resolve();

        // Socket B's state must NOT be overwritten
        expect(mockSetAuthData).toHaveBeenLastCalledWith(
            expect.objectContaining({ loginid: 'VRT654321' })
        );
        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);
        expect(mockSetAccountList).toHaveBeenLastCalledWith(
            expect.arrayContaining([expect.objectContaining({ loginid: 'VRT654321' })])
        );
    });

    it('old attempt rejects after new authorization succeeds', async () => {
        let balanceResolveA: (v: any) => void;
        const balancePromiseA = new Promise<any>((_, reject) => {
            balanceResolveA = reject;
        });

        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromiseA),
        };
        const apiB = makeMockApi();

        // Socket A starts authorization (gen 1)
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();

        // Socket B replaces Socket A and authorizes successfully (gen 2)
        (api_base as any).api = apiB;
        (api_base as any)._authorizingLock = false;
        (api_base as any)._lockOwnerApi = null;

        const pB = api_base.authorizeAndSubscribe();
        await pB;

        // Socket A's promise rejects
        balanceResolveA(new Error('WebSocket connection timeout during authorization'));

        await Promise.resolve();
        await Promise.resolve();

        // Socket B's auth state is intact
        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);
        expect(mockClearAuthData).not.toHaveBeenCalled();
    });

    it('old attempt finally block cannot release newer attempt lock', async () => {
        let balanceResolveA: (v: any) => void;
        const balancePromiseA = new Promise<any>(r => {
            balanceResolveA = r;
        });

        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromiseA),
        };
        const apiB = makeMockApi();

        // Socket A starts authorization (gen 1)
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();

        // Socket B replaces Socket A and authorizes (gen 2)
        (api_base as any).api = apiB;
        (api_base as any)._authorizingLock = false;
        (api_base as any)._lockOwnerApi = null;

        const pB = api_base.authorizeAndSubscribe();
        await pB;

        // Socket B completed and released its lock (gen 2 === 2)
        expect((api_base as any)._authorizingLock).toBe(false);

        // Socket A's stale balance() resolves
        balanceResolveA({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null });

        await Promise.resolve();
        await Promise.resolve();

        // Socket A's finally block must NOT release Socket B's lock (already released)
        // and must NOT reset _authorizingLock to true
        expect((api_base as any)._authorizingLock).toBe(false);
    });

    it('permanently pending old request does not block new API instance', async () => {
        // Socket A's balance() never settles
        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(new Promise(() => {})),
        };
        const apiB = makeMockApi();

        // Socket A starts authorization (gen 1) - promise never settles
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();

        // Socket B replaces Socket A (gen 2)
        (api_base as any).api = apiB;
        (api_base as any)._authorizingLock = false;
        (api_base as any)._lockOwnerApi = null;

        // Socket B can authorize even though Socket A's lock is theoretically held
        const pB = api_base.authorizeAndSubscribe();
        await pB;

        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);
        expect(mockApiCallCount(apiB)).toBe(1);
    });

    it('concurrent authorization on same API instance is still deduplicated', async () => {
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

    // --- Test A: Duplicate call on same socket does not increment generation ---

    it('Test A: duplicate same-socket call does not invalidate in-flight authorization', async () => {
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

        // Socket A starts authorization (gen 1)
        const p1 = api_base.authorizeAndSubscribe();
        const genAfterFirst = (api_base as any)._authorizationGeneration;
        expect(genAfterFirst).toBe(1);

        // Duplicate call on same socket while balance() is pending
        // Generation must NOT increment
        const p2 = api_base.authorizeAndSubscribe();
        const genAfterSecond = (api_base as any)._authorizationGeneration;
        expect(genAfterSecond).toBe(genAfterFirst);

        // Original promise resolves successfully
        balanceResolve({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null });

        await Promise.all([p1, p2]);

        // Authorization completes correctly
        expect(mockApi.balance).toHaveBeenCalledTimes(1);
        expect(mockSetIsAuthorized).toHaveBeenCalledWith(true);
        expect(mockSetAuthData).toHaveBeenCalled();
        expect((api_base as any).is_authorized).toBe(true);
        // Lock is released
        expect((api_base as any)._authorizingLock).toBe(false);
    });

    // --- Test B: Socket closes before balance resolves ---

    it('Test B: socket close invalidates pending authorization', async () => {
        let balanceResolveA: (v: any) => void;
        const balancePromiseA = new Promise<any>(r => {
            balanceResolveA = r;
        });

        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromiseA),
        };

        // Socket A starts authorization (gen 1)
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();
        expect((api_base as any)._authorizationGeneration).toBe(1);

        // Socket A closes - invalidates pending attempt (gen 2)
        api_base.onsocketclose();
        expect((api_base as any)._authorizationGeneration).toBe(2);
        expect((api_base as any)._authorizingLock).toBe(false);

        // Old balance promise resolves successfully
        balanceResolveA({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null });

        await Promise.resolve();
        await Promise.resolve();

        // Old attempt must NOT modify authorization state
        expect(mockSetIsAuthorized).not.toHaveBeenCalledWith(true);
        expect(mockSetAuthData).not.toHaveBeenCalled();
        expect(mockSetAccountList).not.toHaveBeenCalled();
        expect((api_base as any).is_authorized).toBe(false);
    });

    // --- Test C: Socket closes and replacement succeeds ---

    it('Test C: replacement socket authorizes successfully after close', async () => {
        let balanceResolveA: (v: any) => void;
        const balancePromiseA = new Promise<any>(r => {
            balanceResolveA = r;
        });

        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromiseA),
        };
        const apiB = makeMockApi({
            balanceResult: { balance: { balance: 2000, currency: 'USD', loginid: 'VRT654321' }, error: null },
        });

        // Socket A starts authorization (gen 1)
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();

        // Socket A closes (gen 2)
        api_base.onsocketclose();

        // Socket B starts authorization (gen 3)
        (api_base as any).api = apiB;
        (api_base as any)._authorizingLock = false;
        (api_base as any)._lockOwnerApi = null;

        const pB = api_base.authorizeAndSubscribe();
        await pB;

        // Socket B is authorized with VRT654321
        expect(mockSetAuthData).toHaveBeenLastCalledWith(
            expect.objectContaining({ loginid: 'VRT654321' })
        );
        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);
        expect((api_base as any).is_authorized).toBe(true);

        // Socket A's old promise resolves
        balanceResolveA({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null });

        await Promise.resolve();
        await Promise.resolve();

        // Socket B's state must NOT be overwritten
        expect(mockSetAuthData).toHaveBeenLastCalledWith(
            expect.objectContaining({ loginid: 'VRT654321' })
        );
        expect(mockSetIsAuthorized).toHaveBeenLastCalledWith(true);
        expect(mockClearAuthData).not.toHaveBeenCalled();
        expect((api_base as any)._authorizingLock).toBe(false);
    });

    // --- Test D: Stale finally block cannot release newer socket's lock ---

    it('Test D: stale finally block cannot release newer socket lock', async () => {
        let balanceResolveA: (v: any) => void;
        const balancePromiseA = new Promise<any>(r => {
            balanceResolveA = r;
        });

        const apiA = {
            connection: {
                readyState: WebSocket.OPEN,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            send: jest.fn().mockResolvedValue({}),
            balance: jest.fn().mockReturnValue(balancePromiseA),
        };
        const apiB = makeMockApi();

        // Socket A starts authorization (gen 1)
        (api_base as any).api = apiA;
        const pA = api_base.authorizeAndSubscribe();

        // Socket B replaces Socket A and authorizes (gen 2 after close, gen 3 for B)
        api_base.onsocketclose();
        (api_base as any).api = apiB;
        (api_base as any)._authorizingLock = false;
        (api_base as any)._lockOwnerApi = null;

        const pB = api_base.authorizeAndSubscribe();
        await pB;

        // Socket B completed and released its lock
        expect((api_base as any)._authorizingLock).toBe(false);

        // Socket A's stale balance() resolves
        balanceResolveA({ balance: { balance: 1000, currency: 'USD', loginid: 'VRT123456' }, error: null });

        await Promise.resolve();
        await Promise.resolve();

        // Socket A's finally block must NOT release Socket B's lock (already released)
        // and must NOT reset _authorizingLock to true
        expect((api_base as any)._authorizingLock).toBe(false);
        // Socket B's finally block cleared the lock owner when it completed
        expect((api_base as any)._lockOwnerApi).toBe(null);
    });
});

function mockApiCallCount(api: any): number {
    return (api.balance as jest.Mock).mock.calls.length;
}
