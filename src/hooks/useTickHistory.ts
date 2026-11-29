import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import {
    CONNECTION_STATUS,
    connectionStatus$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';

const MAX_HISTORY = 5000;

type TTick = { quote: number; epoch: number };

type TUseTickHistoryResult = {
    prices: number[];
    times: number[];
    current_price: number | null;
    is_loading: boolean;
    error: string | null;
};

const parseTick = (quoteValue: unknown, epochValue: unknown): TTick | null => {
    const quote = Number(quoteValue);
    const epoch = Number(epochValue);

    if (!Number.isFinite(quote) || !Number.isFinite(epoch) || epoch <= 0) {
        return null;
    }

    return { quote, epoch };
};

const mergeTicks = (...groups: TTick[][]): TTick[] => {
    const seen = new Set<string>();
    const merged: TTick[] = [];

    groups.forEach(group => {
        group.forEach(tick => {
            const key = `${tick.epoch}:${tick.quote}`;
            if (seen.has(key)) return;
            seen.add(key);
            merged.push(tick);
        });
    });

    return merged
        .sort((a, b) => a.epoch - b.epoch)
        .slice(-MAX_HISTORY);
};

/**
 * Loads historical ticks and subscribes to live ticks for one symbol.
 * Owns only its local message listener and its Deriv subscription.
 * Restarts when the shared API connection is re-established.
 */
export const useTickHistory = (symbol: string, count = 1000): TUseTickHistoryResult => {
    const [ticks, setTicks] = useState<TTick[]>([]);
    const [is_loading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [connectionStatus, setConnectionStatus] = useState<string>(
        () => connectionStatus$.getValue()
    );

    useEffect(() => {
        const subscription = connectionStatus$.subscribe(status => {
            setConnectionStatus(status);
        });

        return () => subscription.unsubscribe();
    }, []);

    useEffect(() => {
        let cancelled = false;
        let historyPending = true;
        let subscriptionId: string | null = null;
        let messageSubscription: { unsubscribe: () => void } | null = null;
        const pendingTicks: TTick[] = [];
        const api = api_base?.api;

        setTicks([]);
        setError(null);

        const forgetSubscription = async (id: string) => {
            if (!api) return;

            try {
                await (api as any).send({ forget: id });
            } catch {
                // The socket may already be closed or the subscription forgotten.
            }
        };

        if (connectionStatus !== CONNECTION_STATUS.OPENED) {
            setIsLoading(false);
            setError(
                connectionStatus === CONNECTION_STATUS.CLOSED
                    ? 'Connection lost. Waiting for Deriv to reconnect…'
                    : null
            );

            return;
        }

        if (!symbol || !api) {
            setIsLoading(false);
            setError(symbol ? 'Deriv API is not available' : null);
            return;
        }

        setIsLoading(true);

        // Subscribe before requesting history so live ticks arriving during the
        // history request can be buffered rather than lost.
        messageSubscription = api.onMessage().subscribe(({ data }: any) => {
            if (cancelled || data?.msg_type !== 'tick' || data?.tick?.symbol !== symbol) {
                return;
            }

            if (data.tick?.id) {
                subscriptionId = data.tick.id;
            }

            const tick = parseTick(data.tick?.quote, data.tick?.epoch);
            if (!tick) return;

            if (historyPending) {
                pendingTicks.push(tick);
                return;
            }

            setTicks(previous => {
                const last = previous[previous.length - 1];

                if (last && last.epoch === tick.epoch && last.quote === tick.quote) {
                    return previous;
                }

                return [...previous, tick].slice(-MAX_HISTORY);
            });
        });

        const loadHistory = async () => {
            try {
                const response: any = await (api as any).send({
                    ticks_history: symbol,
                    adjust_start_time: 1,
                    count: Math.min(Math.max(count, 1), MAX_HISTORY),
                    end: 'latest',
                    style: 'ticks',
                    subscribe: 1,
                });

                if (cancelled) {
                    const id = response?.subscription?.id || subscriptionId;
                    if (id) void forgetSubscription(id);
                    return;
                }

                if (response?.error) {
                    historyPending = false;
                    setError(response.error.message || 'Unable to load tick history');
                    setIsLoading(false);
                    return;
                }

                const historyPrices: unknown[] = Array.isArray(response?.history?.prices)
                    ? response.history.prices
                    : [];
                const historyTimes: unknown[] = Array.isArray(response?.history?.times)
                    ? response.history.times
                    : [];

                const historyTicks = historyPrices
                    .map((price, index) => parseTick(price, historyTimes[index]))
                    .filter((tick): tick is TTick => tick !== null);

                if (response?.subscription?.id) {
                    subscriptionId = response.subscription.id;
                }

                setTicks(mergeTicks(historyTicks, pendingTicks));
                historyPending = false;
                setIsLoading(false);
            } catch (e: any) {
                if (!cancelled) {
                    historyPending = false;
                    setError(e?.message || 'Unable to subscribe to ticks');
                    setIsLoading(false);
                }
            }
        };

        void loadHistory();

        return () => {
            cancelled = true;
            messageSubscription?.unsubscribe();

            if (subscriptionId) {
                void forgetSubscription(subscriptionId);
            }
        };
    }, [symbol, count, connectionStatus]);

    const prices = ticks.map(tick => tick.quote);
    const times = ticks.map(tick => tick.epoch);

    return {
        prices,
        times,
        current_price: prices.length ? prices[prices.length - 1] : null,
        is_loading,
        error,
    };
};
