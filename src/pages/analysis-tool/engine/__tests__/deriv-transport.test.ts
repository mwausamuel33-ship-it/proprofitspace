/** @jest-environment jsdom */
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS, connectionStatus$, setConnectionStatus } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { MarketFeed } from '../../../../analysis-engine';
import { DerivAnalysisTransport } from '../deriv-transport';

jest.mock('@/external/bot-skeleton', () => ({
    api_base: {
        api: null as any,
        pip_sizes: {} as Record<string, number>,
        is_reconnecting: false,
    },
}));

class FakeApi {
    sent: any[] = [];
    listeners: ((msg: any) => void)[] = [];
    unsubscribe = jest.fn();
    historyResponse: any = {};
    subscribeResponse: any = { subscription: { id: 'sub-1' } };
    subscribeError: string | null = null;

    send = jest.fn(async (req: any) => {
        this.sent.push(req);
        if (req.subscribe !== undefined) {
            if (this.subscribeError) throw new Error(this.subscribeError);
            return this.subscribeResponse;
        }
        return this.historyResponse;
    });

    onMessage() {
        return {
            subscribe: (cb: (msg: any) => void) => {
                this.listeners.push(cb);
                return { unsubscribe: this.unsubscribe };
            },
        };
    }

    emit(msg: any) {
        this.listeners.forEach(l => l({ data: msg }));
    }
}

const tickMsg = (symbol: string, epoch: number, quote: number, pipSize?: number) => ({
    msg_type: 'tick',
    tick: {
        symbol,
        epoch,
        quote: String(quote),
        ...(pipSize === undefined ? {} : { pip_size: pipSize }),
    },
});

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const historyResponse = (from: number, to: number) => ({
    history: { prices: range(from, to).map(e => 100 + (e % 10) / 100), times: range(from, to) },
    pip_size: 2,
});
const flush = () => new Promise(r => setTimeout(r, 0));
const until = async (predicate: () => boolean, timeoutMs = 1000) => {
    const start = Date.now();
    while (!predicate()) {
        if (Date.now() - start > timeoutMs) throw new Error('condition not met in time');
        await flush();
    }
};

describe('DerivAnalysisTransport precision handling', () => {
    beforeEach(() => {
        (api_base as any).api = null;
        (api_base as any).pip_sizes = {};
        (api_base as any).is_reconnecting = false;
        jest.restoreAllMocks();
    });

    it('forwards ticks with the tick precision and caches it for later ticks', async () => {
        const api = new FakeApi();
        (api_base as any).api = api;
        const transport = new DerivAnalysisTransport();
        const seen: any[] = [];
        await transport.subscribe({ ticks: 'R_100', subscribe: 1 }, m => seen.push(m));

        api.emit(tickMsg('R_100', 1, 100.11, 2));
        expect(seen).toHaveLength(1);
        expect(seen[0].tick.pip_size).toBe(2);

        // No pip_size on the tick, but the cache from the previous tick is authoritative.
        api.emit(tickMsg('R_100', 2, 100.12));
        expect(seen).toHaveLength(2);
        expect(seen[1].tick.pip_size).toBe(2);
    });

    it('falls back to metadata when the tick omits pip_size, drops the tick with one warning when unknown, and never guesses', async () => {
        const api = new FakeApi();
        (api_base as any).api = api;
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const transport = new DerivAnalysisTransport();
        const seen: any[] = [];
        await transport.subscribe({ ticks: 'R_100', subscribe: 1 }, m => seen.push(m));

        api.emit(tickMsg('R_100', 1, 100.11)); // no pip_size, no metadata → dropped, not guessed
        expect(seen).toHaveLength(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('no pip_size for R_100');

        (api_base as any).pip_sizes = { R_100: 3 }; // metadata becomes available
        api.emit(tickMsg('R_100', 2, 100.12));
        expect(seen).toHaveLength(1);
        expect(seen[0].tick.pip_size).toBe(3);

        // The cached metadata is reused and no second warning is emitted.
        (api_base as any).pip_sizes = {};
        api.emit(tickMsg('R_100', 3, 100.13));
        expect(seen).toHaveLength(2);
        expect(seen[1].tick.pip_size).toBe(3);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('fills history pip_size from metadata when the response omits it and refuses when it is unknown', async () => {
        const api = new FakeApi();
        (api_base as any).api = api;
        (api_base as any).pip_sizes = { R_100: 2 };
        const transport = new DerivAnalysisTransport();

        api.historyResponse = { history: { prices: ['100.1'], times: [1] } };
        await expect(transport.send({ ticks_history: 'R_100', count: 1 })).resolves.toMatchObject({ pip_size: 2 });

        (api_base as any).pip_sizes = {};
        await expect(transport.send({ ticks_history: 'R_100', count: 1 })).rejects.toThrow('Price precision is unavailable for R_100');
    });

    it('rejects when Deriv does not confirm a subscription id and removes its listener', async () => {
        const api = new FakeApi();
        (api_base as any).api = api;
        const transport = new DerivAnalysisTransport();
        api.subscribeResponse = {};

        await expect(transport.subscribe({ ticks: 'R_100', subscribe: 1 }, jest.fn())).rejects.toThrow(
            'Tick subscription was not confirmed by Deriv'
        );
        expect(api.unsubscribe).toHaveBeenCalled();
    });

    it('forgets only the subscription it created on unsubscribe', async () => {
        const api = new FakeApi();
        (api_base as any).api = api;
        const transport = new DerivAnalysisTransport();
        const cancel = await transport.subscribe({ ticks: 'R_100', subscribe: 1 }, jest.fn());

        cancel();
        expect(api.unsubscribe).toHaveBeenCalled();
        expect(api.sent).toContainEqual({ forget: 'sub-1' });
    });

    it('requires a market symbol', async () => {
        const api = new FakeApi();
        (api_base as any).api = api;
        const transport = new DerivAnalysisTransport();
        await expect(transport.subscribe({ subscribe: 1 }, jest.fn())).rejects.toThrow('A market symbol is required for tick subscription');
        expect(api.send).not.toHaveBeenCalled();
    });
});

describe('DerivAnalysisTransport with a replaced API instance', () => {
    beforeEach(() => {
        (api_base as any).api = null;
        (api_base as any).pip_sizes = { R_100: 2 };
        (api_base as any).is_reconnecting = false;
        setConnectionStatus(CONNECTION_STATUS.UNKNOWN);
    });

    it('reconnects on the new API, forgets the old subscription and ignores stale old-API ticks', async () => {
        const oldApi = new FakeApi();
        const newApi = new FakeApi();
        oldApi.historyResponse = historyResponse(10000, 10999);
        newApi.historyResponse = historyResponse(10000, 10999);
        (api_base as any).api = oldApi;
        setConnectionStatus(CONNECTION_STATUS.OPENED);

        const feed = new MarketFeed(new DerivAnalysisTransport(), 'R_100', { now: () => 11001 });
        feed.start();
        await until(() => oldApi.sent.some(r => r.subscribe === 1));
        await until(() => feed.buffer.size === 1000);
        expect(feed.status()).toBe('STALE'); // history loaded, no live tick yet

        // api_base.init() replaced the connection and the socket closed/reopened.
        (api_base as any).api = newApi;
        setConnectionStatus(CONNECTION_STATUS.CLOSED);
        await flush();
        setConnectionStatus(CONNECTION_STATUS.OPENED);
        await until(() => newApi.sent.some(r => r.subscribe === 1));
        await until(() => feed.buffer.size === 1000);
        await until(() => oldApi.unsubscribe.mock.calls.length > 0);

        // Exactly one active subscription on the new API and the old one was forgotten.
        expect(newApi.sent.filter(r => r.subscribe === 1)).toHaveLength(1);
        expect(oldApi.sent).toContainEqual({ forget: 'sub-1' });

        // A tick pushed to the replaced API must not reach the feed.
        oldApi.emit(tickMsg('R_100', 99999, 500));
        await flush();
        expect(feed.buffer.lastEpoch).toBe(10999);

        // A live tick on the new API is accepted.
        newApi.emit(tickMsg('R_100', 11000, 100.5));
        await flush();
        expect(feed.buffer.lastEpoch).toBe(11000);
        expect(feed.status()).toBe('LIVE');

        feed.stop();
    });
});