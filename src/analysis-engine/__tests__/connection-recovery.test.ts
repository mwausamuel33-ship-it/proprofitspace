import { ConnectionState, DerivTransport, MarketFeed } from '..';

type Sub = { request: any; cb: (m: any) => void; cancelled: boolean };

class FakeTransport implements DerivTransport {
    state: ConnectionState = 'open';
    subs: Sub[] = [];
    requests: any[] = [];
    historyResponder: (req: any) => Promise<any> = async () => ({});
    subscribeFails = 0;
    subscribeAttempts = 0;
    private listeners = new Set<(s: ConnectionState) => void>();

    async send(req: Record<string, unknown>) {
        this.requests.push(req);
        if (req.ticks_history) return this.historyResponder(req);
        return {};
    }

    async subscribe(req: Record<string, unknown>, cb: (m: any) => void) {
        this.subscribeAttempts += 1;
        if (this.subscribeFails > 0) {
            this.subscribeFails -= 1;
            throw new Error('subscribe rejected');
        }
        const sub: Sub = { request: req, cb, cancelled: false };
        this.subs.push(sub);
        return () => {
            sub.cancelled = true;
        };
    }

    onConnectionChange(cb: (s: ConnectionState) => void) {
        this.listeners.add(cb);
        cb(this.state);
        return () => {
            this.listeners.delete(cb);
        };
    }

    set(state: ConnectionState) {
        this.state = state;
        [...this.listeners].forEach(l => l(state));
    }

    push(tick: any) {
        this.subs.filter(s => !s.cancelled).forEach(s => s.cb({ tick }));
    }

    reconnecting(): boolean {
        return false;
    }
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const quoteOf = (e: number) => 100 + (e % 10) / 100;
const history = (epochs: number[]) => ({ history: { prices: epochs.map(quoteOf), times: epochs }, pip_size: 2 });
const tick = (epoch: number, symbol = 'R_100') => ({ epoch, quote: quoteOf(epoch), pip_size: 2, symbol });
const flush = () => new Promise(r => setTimeout(r, 0));
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('MarketFeed bounded connection recovery', () => {
    it('retries a failed history load with backoff, recovers and replaces the subscription', async () => {
        const t = new FakeTransport();
        let attempts = 0;
        t.historyResponder = async () => {
            attempts += 1;
            if (attempts === 1) throw new Error('socket closed');
            return history(range(2000, 2999));
        };
        const feed = new MarketFeed(t, 'R_100', { now: () => 3000, retry: { maxAttempts: 4, baseDelayMs: 5, maxDelayMs: 20 } });
        feed.start();
        await flush();
        expect(attempts).toBe(1);
        expect(feed.lastError).toBe('socket closed');

        await wait(30);
        await flush();
        expect(attempts).toBe(2);
        expect(feed.lastError).toBeNull();
        expect(feed.buffer.size).toBe(1000);
        expect(t.subs).toHaveLength(2);
        expect(t.subs[0].cancelled).toBe(true); // the stale subscription is dropped before the retry
        expect(t.subs[1].cancelled).toBe(false);

        t.push(tick(3000));
        expect(feed.status()).toBe('LIVE');
    });

    it('retries when the tick subscription itself is rejected and recovers', async () => {
        const t = new FakeTransport();
        t.subscribeFails = 1;
        t.historyResponder = async () => history(range(7000, 7999));
        const feed = new MarketFeed(t, 'R_100', { now: () => 8000, retry: { maxAttempts: 3, baseDelayMs: 5 } });
        feed.start();
        await wait(50);
        await flush();
        expect(t.subscribeAttempts).toBe(2); // rejected once, retried once
        expect(t.subs).toHaveLength(1);
        expect(feed.lastError).toBeNull();
        expect(feed.loading).toBe(false);

        t.push(tick(8000));
        expect(feed.status()).toBe('LIVE');
    });

    it('gives up when subscription attempts keep being rejected', async () => {
        const t = new FakeTransport();
        t.subscribeFails = 10;
        t.historyResponder = async () => history(range(7500, 8499));
        const feed = new MarketFeed(t, 'R_100', { now: () => 8500, retry: { maxAttempts: 2, baseDelayMs: 5 } });
        feed.start();
        await wait(100);
        expect(t.subscribeAttempts).toBe(3); // initial + 2 retries, then give up
        expect(t.subs).toHaveLength(0);
        expect(feed.lastError).toBe('subscribe rejected');
        expect(feed.loading).toBe(false);
    });

    it('gives up after maxAttempts, keeps the error visible and stops retrying', async () => {
        const t = new FakeTransport();
        t.historyResponder = async () => {
            throw new Error('still down');
        };
        const feed = new MarketFeed(t, 'R_100', { now: () => 9000, retry: { maxAttempts: 2, baseDelayMs: 5, maxDelayMs: 10 } });
        feed.start();
        await wait(100);
        // initial load + 2 retries, then the budget is exhausted
        expect(t.subs).toHaveLength(3);
        expect(feed.lastError).toBe('still down');
        expect(feed.loading).toBe(false);

        const subsBefore = t.subs.length;
        await wait(100);
        expect(t.subs).toHaveLength(subsBefore); // no infinite retries
    });

    it('does not retry a deterministic history parse error and surfaces it', async () => {
        const t = new FakeTransport();
        t.historyResponder = async () => ({ history: { prices: [1], times: [1, 2] }, pip_size: 2 });
        const feed = new MarketFeed(t, 'R_100', { now: () => 9500, retry: { maxAttempts: 5, baseDelayMs: 10 } });
        feed.start();
        await wait(100);
        expect(t.subs).toHaveLength(1); // a malformed response will not fix itself
        expect(feed.lastError).toContain('no usable');
    });

    it('stop() cancels a pending retry and never loads again', async () => {
        const t = new FakeTransport();
        t.historyResponder = async () => {
            throw new Error('down');
        };
        const feed = new MarketFeed(t, 'R_100', { now: () => 10000, retry: { maxAttempts: 5, baseDelayMs: 200 } });
        feed.start();
        await flush();
        expect(t.subs).toHaveLength(1);
        feed.stop();
        await wait(300); // the retry would have fired at ~200ms if it were not cancelled
        expect(t.subs).toHaveLength(1);
        expect(feed.loading).toBe(false);
    });

    it('resets the retry budget when the connection reopens', async () => {
        const t = new FakeTransport();
        let down = true;
        t.historyResponder = async () => {
            if (down) throw new Error('down');
            return history(range(11000, 11999));
        };
        const feed = new MarketFeed(t, 'R_100', { now: () => 12000, retry: { maxAttempts: 2, baseDelayMs: 5 } });
        feed.start();
        await wait(100);
        expect(t.subs).toHaveLength(3); // budget exhausted while down
        expect(feed.lastError).toBe('down');

        down = false;
        t.set('closed');
        t.set('open');
        await wait(50);
        await flush();
        expect(t.subs).toHaveLength(4); // fresh connection, budget was reset
        expect(feed.lastError).toBeNull();
        expect(feed.buffer.size).toBe(1000);

        t.push(tick(12001));
        expect(feed.status()).toBe('LIVE');
    });

    it('a stale scheduled retry cannot execute after a newer generation', async () => {
        const t = new FakeTransport();
        t.historyResponder = async () => {
            throw new Error('down');
        };
        const feed = new MarketFeed(t, 'R_100', {
            now: () => 3000,
            retry: { maxAttempts: 5, baseDelayMs: 50, maxDelayMs: 200 },
        });
        feed.start();
        await flush();
        expect(t.subs).toHaveLength(1); // subscribe succeeded, history failed → retry scheduled
        expect(t.subscribeAttempts).toBe(1);

        // A newer load takes over and bumps the generation without clearing this timer.
        (feed as any).generation += 1;

        // Wait well past the original retry delay.
        await wait(300);
        await flush();

        // The stale retry must not have executed a new subscription or load.
        expect(t.subscribeAttempts).toBe(1);
        expect(t.subs).toHaveLength(1);
        expect(feed.loading).toBe(false);
    });
});