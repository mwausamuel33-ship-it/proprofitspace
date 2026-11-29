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
        subscription: { id: 'subscription-1' },
    };

    const createApiMock = (sendImplementation?: (request: any) => Promise<any>) => {
        unsubscribeMock = jest.fn();

        return {
            send: jest.fn(sendImplementation || (async request => {
                if (request.ticks_history) return historyResponse;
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
        apiMock.send.mockResolvedValueOnce({
            history: {
                prices: ['100.12', 'bad-price', '100.14', '100.15'],
                times: [100, 101, 0, 103],
            },
            subscription: { id: 'history-sub' },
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
                expect.objectContaining({ ticks_history: 'R_100', subscribe: 1 })
            );
            expect(result.current.prices).toHaveLength(3);
        });
    });

    it('unsubscribes its listener and forgets its own server subscription on unmount', async () => {
        const { result, unmount } = renderHook(() => useTickHistory('R_100', 100));

        await waitFor(() => expect(result.current.prices).toHaveLength(3));

        unmount();

        expect(unsubscribeMock).toHaveBeenCalledTimes(1);
        expect(apiMock.send).toHaveBeenCalledWith({ forget: 'subscription-1' });
    });
});
