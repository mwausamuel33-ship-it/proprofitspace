import { DataStatus, deriveStatus } from './status';
import { RawTick, TickBuffer } from './tick-buffer';
import { ConnectionState, DerivTransport } from './transport';

/** Turn a ticks_history response into raw ticks. Throws, rather than guessing, when anything is missing. */
export const parseHistory = (response: any): RawTick[] => {
    if (response?.error) throw new Error(response.error.message || 'Deriv returned an error for ticks_history');
    const prices = response?.history?.prices;
    const times = response?.history?.times;
    const pipSize = response?.pip_size;
    if (!Array.isArray(prices) || !Array.isArray(times) || prices.length === 0 || prices.length !== times.length) {
        throw new Error('ticks_history returned no usable prices and times');
    }
    if (!Number.isInteger(pipSize)) throw new Error('ticks_history did not say how many decimals this market uses (pip_size)');
    return prices.map((quote: number | string, i: number) => ({ epoch: Number(times[i]), quote, pipSize }));
};

/**
 * One market's data pipeline: history first, then live ticks, merged into a validated TickBuffer.
 * The live subscription starts BEFORE history is requested, so no tick can fall in between;
 * the buffer drops the overlap. After a reconnect the history is loaded again to fill any gap.
 */
export class MarketFeed {
    readonly buffer = new TickBuffer(1000);
    lastError: string | null = null;
    historyLoadedAt: number | null = null;
    loading = false;
    private state: ConnectionState = 'closed';
    private cancelLive: (() => void) | null = null;
    private stopConnection: (() => void) | null = null;
    private listeners = new Set<() => void>();
    private generation = 0; // makes work that finishes after stop() or a reconnect harmless
    private hasLiveTick = false; // set once at least one live tick has been ingested
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private retryAttempt = 0;

    constructor(
        private transport: DerivTransport,
        readonly symbol: string,
        private options: {
            count?: number;
            now?: () => number;
            retry?: { maxAttempts?: number; baseDelayMs?: number; maxDelayMs?: number };
        } = {}
    ) {}

    private now(): number {
        return this.options.now ? this.options.now() : Date.now() / 1000;
    }

    start(): void {
        if (this.stopConnection) return;
        this.stopConnection = this.transport.onConnectionChange(state => {
            const previous = this.state;
            this.state = state;
            if (state !== 'open') {
                this.generation += 1;
                this.dropLive();
                this.loading = false;
                this.clearRetryTimer();
                this.retryAttempt = 0;
            }
            this.emit();
            if (state === 'open' && previous !== 'open') void this.load(true);
        });
    }

    stop(): void {
        this.generation += 1;
        this.dropLive();
        this.clearRetryTimer();
        this.retryAttempt = 0;
        this.stopConnection?.();
        this.stopConnection = null;
        this.listeners.clear();
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    status(): DataStatus {
        return deriveStatus({
            connected: this.state === 'open' && this.hasLiveTick,
            reconnecting: this.state === 'connecting' || this.transport.reconnecting(),
            lastTickEpoch: this.buffer.lastEpoch,
            medianIntervalSeconds: this.buffer.medianInterval(),
            nowEpoch: this.now(),
        });
    }

    private emit(): void {
        this.listeners.forEach(l => l());
    }

    private dropLive(): void {
        this.cancelLive?.();
        this.cancelLive = null;
        // The previous subscription can no longer verify LIVE. History is retained by
        // the buffer, so the feed becomes STALE (not DISCONNECTED) while reloading.
        this.hasLiveTick = false;
    }

    /** True when the Deriv socket is open and not reconnecting, even if no live tick is verified yet. */
    isSocketOpen(): boolean {
        return this.state === 'open' && !this.transport.reconnecting();
    }

    private async load(resetBudget: boolean): Promise<void> {
        if (resetBudget) {
            this.retryAttempt = 0;
            this.clearRetryTimer();
        }
        const generation = ++this.generation;
        this.loading = true;
        this.buffer.beginHistoryLoad();
        // Always drop any previous live subscription first so a retry / re-open can
        // never stack a second tick subscription on top of the current one.
        this.dropLive();
        this.emit();
        let cancel: (() => void) | null = null;
        try {
            cancel = await this.transport.subscribe({ ticks: this.symbol, subscribe: 1 }, m => this.onMessage(generation, m));
        } catch (e) {
            // A stale load must not clear the loading flag or emit for a newer load.
            if (generation !== this.generation) return;
            this.buffer.abortHistoryLoad();
            this.lastError = e instanceof Error ? e.message : String(e);
            this.scheduleRetry();
            this.loading = false;
            this.emit();
            return;
        }
        if (generation !== this.generation) {
            cancel();
            return;
        }
        this.cancelLive = cancel;
        let response: any;
        try {
            response = await this.transport.send({
                ticks_history: this.symbol,
                adjust_start_time: 1,
                count: this.options.count ?? 1000,
                end: 'latest',
                style: 'ticks',
            });
        } catch (e) {
            if (generation !== this.generation) return;
            this.buffer.abortHistoryLoad();
            this.lastError = e instanceof Error ? e.message : String(e);
            this.scheduleRetry();
            this.loading = false;
            this.emit();
            return;
        }
        if (generation !== this.generation) return;
        try {
            const history = parseHistory(response);
            this.buffer.completeHistoryLoad(history);
            this.historyLoadedAt = this.now();
            this.lastError = null;
            this.retryAttempt = 0;
            this.clearRetryTimer();
        } catch (e) {
            if (generation === this.generation) {
                this.buffer.abortHistoryLoad();
                this.lastError = e instanceof Error ? e.message : String(e);
                // Data-validation errors are deterministic: retrying will not help,
                // so leave them visible instead of looping.
            }
        }
        if (generation !== this.generation) return;
        this.loading = false;
        this.emit();
    }

    private scheduleRetry(): void {
        const retry = this.options.retry ?? {};
        const maxAttempts = retry.maxAttempts ?? 4;
        if (this.retryAttempt >= maxAttempts) {
            // Gave up. lastError already holds the final failure and is surfaced by the UI.
            this.clearRetryTimer();
            return;
        }
        this.retryAttempt += 1;
        const base = retry.baseDelayMs ?? 500;
        const maxDelay = retry.maxDelayMs ?? 8000;
        const delay = Math.min(base * Math.pow(2, this.retryAttempt - 1), maxDelay);
        const scheduledGeneration = this.generation;
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            if (scheduledGeneration !== this.generation || this.state !== 'open') {
                this.clearRetryTimer();
                return;
            }
            void this.load(false);
        }, delay);
    }

    private clearRetryTimer(): void {
        if (this.retryTimer !== null) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
    }

    private onMessage(generation: number, message: any): void {
        if (generation !== this.generation) return;
        if (message?.error) {
            this.lastError = message.error.message || 'Deriv returned an error on the tick stream';
            this.emit();
            return;
        }
        const t = message?.tick;
        if (!t || t.symbol !== this.symbol) return;
        this.buffer.ingestLive({ epoch: Number(t.epoch), quote: t.quote, pipSize: t.pip_size });
        this.hasLiveTick = true;
        this.emit();
    }
}
