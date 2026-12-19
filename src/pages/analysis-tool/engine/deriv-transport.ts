import { api_base } from '@/external/bot-skeleton';
import {
    CONNECTION_STATUS,
    connectionStatus$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { ConnectionState, DerivTransport } from '../../../analysis-engine';

type DerivApi = {
    send: (request: unknown) => Promise<any>;
    onMessage: () => {
        subscribe: (callback: (message: any) => void) => { unsubscribe: () => void };
    };
};

const validPrecision = (value: unknown): value is number =>
    Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 8;

const getPrecision = (symbol: string): number | null => {
    const sizes = api_base.pip_sizes as Record<string, unknown>;
    const precision = sizes?.[symbol];
    return validPrecision(precision) ? precision : null;
};

const getConnectionState = (status: string): ConnectionState => {
    if (status === CONNECTION_STATUS.OPENED) return 'open';
    if (status === CONNECTION_STATUS.CLOSED) return 'closed';
    return 'connecting';
};

/**
 * Adapter over the application's existing Deriv connection.
 * Owns only the message listeners and tick subscriptions it creates.
 */
export class DerivAnalysisTransport implements DerivTransport {
    private readonly precisionBySymbol = new Map<string, number>();
    private readonly warnedPrecision = new Set<string>();

    /** Resolve a tick's precision from the tick, then cached metadata, then active-symbol metadata. Never guesses. */
    private resolvePrecision(symbol: string, tickPipSize: unknown): number | null {
        if (validPrecision(tickPipSize)) {
            this.precisionBySymbol.set(symbol, tickPipSize);
            return tickPipSize;
        }
        const cached = this.precisionBySymbol.get(symbol);
        if (validPrecision(cached)) return cached;
        const meta = getPrecision(symbol);
        if (meta !== null) {
            this.precisionBySymbol.set(symbol, meta);
            return meta;
        }
        return null;
    }

    private getApi(): DerivApi {
        const api = api_base?.api as unknown as DerivApi | null;
        if (!api) throw new Error('Deriv API is not available. Connect your account first.');
        return api;
    }

    async send(request: Record<string, unknown>): Promise<any> {
        const api = this.getApi();

        try {
            const response = await api.send(request);

            if (response?.error) {
                throw new Error(response.error.message || 'Deriv API request failed');
            }

            // History responses do not always contain pip_size.
            // Use the active-symbol metadata only when the response omits it.
            if (request.ticks_history && !validPrecision(response?.pip_size)) {
                const precision = getPrecision(String(request.ticks_history));
                if (precision === null) {
                    throw new Error(
                        `Price precision is unavailable for ${String(request.ticks_history)}`
                    );
                }
                return { ...response, pip_size: precision };
            }

            return response;
        } catch (error) {
            throw error instanceof Error
                ? error
                : new Error('Deriv API request failed');
        }
    }

    async subscribe(
        request: Record<string, unknown>,
        onMessage: (message: any) => void
    ): Promise<() => void> {
        const api = this.getApi();
        const symbol = String(request.ticks ?? '');

        if (!symbol) throw new Error('A market symbol is required for tick subscription');

        let active = true;
        let subscriptionId: string | null = null;

        // Listen before subscribing so the first live tick cannot be missed.
        const messageSubscription = api.onMessage().subscribe(({ data }: any) => {
            if (!active) return;

            const message = data && typeof data === 'object' ? data : {};
            const tick = message.tick;

            if (message.msg_type !== 'tick' || tick?.symbol !== symbol) return;

            const precision = this.resolvePrecision(symbol, tick.pip_size);
            if (precision === null) {
                // Never guess precision. Report once per symbol so this is not silent.
                if (!this.warnedPrecision.has(symbol)) {
                    this.warnedPrecision.add(symbol);
                    console.warn(`[DerivAnalysisTransport] no pip_size for ${symbol}; holding tick until precision is known`);
                }
                return;
            }

            if (message.subscription?.id) {
                subscriptionId = String(message.subscription.id);
            }

            onMessage({
                ...message,
                tick: { ...tick, pip_size: precision },
            });
        });

        try {
            const response = await api.send(request);

            if (response?.error) {
                throw new Error(response.error.message || 'Tick subscription failed');
            }

            if (response?.subscription?.id) {
                subscriptionId = String(response.subscription.id);
            }
            if (!response?.subscription?.id && !subscriptionId) {
                // Do not pretend a subscription exists when Deriv did not confirm one;
                // surface it as a retryable failure instead of silently receiving no ticks.
                throw new Error('Tick subscription was not confirmed by Deriv');
            }

            if (!active) {
                if (subscriptionId) {
                    void api.send({ forget: subscriptionId }).catch(() => {});
                }
                return () => {};
            }
        } catch (error) {
            active = false;
            messageSubscription.unsubscribe();
            throw error instanceof Error ? error : new Error('Tick subscription failed');
        }

        return () => {
            if (!active) return;
            active = false;
            messageSubscription.unsubscribe();

            // Forget only the subscription created by this adapter.
            if (subscriptionId) {
                void api.send({ forget: subscriptionId }).catch(() => {});
            }
        };
    }

    onConnectionChange(callback: (state: ConnectionState) => void): () => void {
        const subscription = connectionStatus$.subscribe(status => {
            callback(getConnectionState(status));
        });

        return () => subscription.unsubscribe();
    }

    reconnecting(): boolean {
        return (api_base as { is_reconnecting?: boolean }).is_reconnecting === true;
    }
}

export const derivTransport = new DerivAnalysisTransport();
