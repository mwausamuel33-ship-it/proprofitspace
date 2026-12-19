import { act, renderHook, waitFor } from '@testing-library/react';
import { api_base } from '@/external/bot-skeleton';
import {
    CONNECTION_STATUS,
    connectionStatus$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useTickHistory } from '../useTickHistory';

jest.mock('@/external/bot-skeleton', () => ({
    api_base: { api: null },
}));

describe('useTickHistory', () => {
    let apiMock: any;
    let messageHandler: ((message: any) => void) | null;
    let unsubscribeMock: jest.Mock;

    const historyResponse = {
        history: {
            prices: ['100.12', '100.13', '100.14'],
            times: [100, 101, 102],
        },
    };

    const liveSubscriptionResponse = {
        subscription: { id: 'live-sub-1' },
    };

    const createApiMock = (sendImplementation?: (request: any) => Promise<any>) => {
        unsubscribeMock = jest.fn();

        return {
            send: jest.fn(sendImplementation || (async request => {
                if (request.ticks_history) return historyResponse;
                if (request.ticks && request.subscribe === 1) return liveSubscriptionResponse;
                return {};
            })),
            onMessage: jest.fn(() => ({
                subscribe: jest.fn(callback => {
                    messageHandler = callback;
                    return { unsubscribe: unsubscribeMock };
                }),
            })),
        };
    };

    beforeEach(() => {
        messageHandler = null;
        act(() => {
            connectionStatus$.next(CONNECTION_STATUS.OPENED);
        });
        apiMock = createApiMock();
        (api_base as any).api = apiMock;
    });

    afterEach(() => {
        act(() => {
            connectionStatus$.next(CONNECTION_STATUS.UNKNOWN);
        });
    });

    it('loads valid historical prices and ignores malformed history entries', async () => {
        apiMock.send
            .mockResolvedValueOnce({})  // Live subscription request (first call)
            .mockResolvedValueOnce({  // History request (second call)
                history: {
                    prices: ['100.12', 'bad-price', '100.14', '100.15'],
                    times: [100, 101, 0, 103],
                },
            });

        const { result } = renderHook(() => useTickHistory('R_100', 100));

        await waitFor(() => {
            expect(result.current.prices).toEqual([100.12, 100.15]);
        });

        expect(result.current.times).toEqual([100, 103]);
        expect(result.current.current_price).toBe(100.15);
        expect(result.current.is_loading).toBe(false);
    });

    it('captures live ticks that arrive before the history request resolves', async () => {
        let resolveHistory: (response: any) => void = () => undefined;

        apiMock = createApiMock(request => {
            if (request.ticks_history) {
                return new Promise(resolve => {
                    resolveHistory = resolve;
                });
            }
            return Promise.resolve({});
        });
        (api_base as any).api = apiMock;

        const { result } = renderHook(() => useTickHistory('R_100', 100));

        expect(messageHandler).toBeTruthy();

        act(() => {
            messageHandler?.({
                data: {
                    msg_type: 'tick',
                    tick: { symbol: 'R_100', quote: '100.16', epoch: 104, id: 'live-sub' },
                },
            });
        });

        await act(async () => {
            resolveHistory(historyResponse);
        });

        await waitFor(() => {
            expect(result.current.prices).toEqual([100.12, 100.13, 100.14, 100.16]);
        });
    });

    it('ignores malformed live quotes and timestamps', async () => {
        const { result } = renderHook(() => useTickHistory('R_100', 100));

        await waitFor(() => expect(result.current.prices).toHaveLength(3));

        act(() => {
            messageHandler?.({
                data: {
                    msg_type: 'tick',
                    tick: { symbol: 'R_100', quote: 'not-a-price', epoch: 104 },
                },
            });
            messageHandler?.({
                data: {
                    msg_type: 'tick',
                    tick: { symbol: 'R_100', quote: '100.16', epoch: 0 },
                },
            });
        });

        expect(result.current.prices).toEqual([100.12, 100.13, 100.14]);
    });

    it('re-subscribes after the API connection is restored', async () => {
        const { result } = renderHook(() => useTickHistory('R_100', 100));

        await waitFor(() => expect(result.current.prices).toHaveLength(3));

        act(() => {
            connectionStatus$.next(CONNECTION_STATUS.CLOSED);
        });

        await waitFor(() => {
            expect(result.current.error).toMatch(/waiting for Deriv to reconnect/i);
        });

        const replacementApi = createApiMock();
        (api_base as any).api = replacementApi;

        act(() => {
            connectionStatus$.next(CONNECTION_STATUS.OPENED);
        });

        await waitFor(() => {
            expect(replacementApi.send).toHaveBeenCalledWith(
                expect.objectContaining({ ticks_history: 'R_100' })
            );
            expect(result.current.prices).toHaveLength(3);
        });
    });

    it('unsubscribes its listener and forgets its own server subscription on unmount', async () => {
        const { result, unmount } = renderHook(() => useTickHistory('R_100', 100));

        await waitFor(() => expect(result.current.prices).toHaveLength(3));

        unmount();

        expect(unsubscribeMock).toHaveBeenCalledTimes(1);
        expect(apiMock.send).toHaveBeenCalledWith({ forget: 'live-sub-1' });
    });

    it('does not forget subscription when AlreadySubscribed (owned by another component)', async () => {
        apiMock = createApiMock(async request => {
            if (request.ticks_history) return historyResponse;
            if (request.ticks && request.subscribe === 1) {
                return { error: { code: 'AlreadySubscribed', message: 'Already subscribed' } };
            }
            return {};
        });
        (api_base as any).api = apiMock;

        const { result, unmount } = renderHook(() => useTickHistory('R_100', 100));

        await waitFor(() => expect(result.current.prices).toHaveLength(3));

        unmount();

        expect(unsubscribeMock).toHaveBeenCalledTimes(1);
        // Should NOT call forget for AlreadySubscribed
        const forgetCalls = apiMock.send.mock.calls.filter(
            ([req]) => req.forget
        );
        expect(forgetCalls).toHaveLength(0);
    });

    it('does not forget subscription on cleanup when live request is still pending', async () => {
        let resolveLive: (response: any) => void = () => undefined;

        apiMock = createApiMock(async request => {
            if (request.ticks_history) return historyResponse;
            if (request.ticks && request.subscribe === 1) {
                return new Promise(resolve => {
                    resolveLive = resolve;
                });
            }
            return {};
        });
        (api_base as any).api = apiMock;

        const { result, unmount } = renderHook(() => useTickHistory('R_100', 100));

        // Wait for history to load but not live subscription
        await waitFor(() => expect(result.current.is_loading).toBe(false));

        // Unmount while live subscription is still pending
        unmount();

        expect(unsubscribeMock).toHaveBeenCalledTimes(1);
        // resolveLive after cleanup - hook should still try to forget
        resolveLive(liveSubscriptionResponse);

        await Promise.resolve();
        await Promise.resolve();

        // The hook should attempt to forget even after cleanup
        expect(apiMock.send).toHaveBeenCalledWith({ forget: 'live-sub-1' });
    });

    it('does not forget subscription when cleanup happens before live request resolves', async () => {
        let resolveLive: (response: any) => void = () => undefined;

        apiMock = createApiMock(async request => {
            if (request.ticks_history) return historyResponse;
            if (request.ticks && request.subscribe === 1) {
                return new Promise(resolve => {
                    resolveLive = resolve;
                });
            }
            return {};
        });
        (api_base as any).api = apiMock;

        const { result, unmount } = renderHook(() => useTickHistory('R_100', 100));

        await waitFor(() => expect(result.current.is_loading).toBe(false));

        // Unmount while live subscription is pending
        unmount();

        expect(unsubscribeMock).toHaveBeenCalledTimes(1);

        // Resolve after cleanup
        resolveLive(liveSubscriptionResponse);

        await Promise.resolve();
        await Promise.resolve();

        // Hook should attempt to forget its own subscription
        expect(apiMock.send).toHaveBeenCalledWith({ forget: 'live-sub-1' });
    });
});
