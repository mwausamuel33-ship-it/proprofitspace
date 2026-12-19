import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import {
    CONNECTION_STATUS,
    connectionStatus$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';

const MAX_HISTORY = 5000;
const HISTORY_ATTEMPTS = 3;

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

    return merged.sort((a, b) => a.epoch - b.epoch).slice(-MAX_HISTORY);
};

// The Deriv API rejects with the raw response ({ error: { code, message } }),
// so the code/message are nested under `error`.
const errorCode = (e: any): string => e?.error?.code ?? e?.code ?? '';
const errorText = (e: any): string => e?.error?.message ?? e?.message ?? '';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Loads historical ticks and follows live ticks for one symbol.
 * History is requested WITHOUT `subscribe`, so it cannot fail with
 * AlreadySubscribed. This hook never forgets subscriptions it did not create.
 */
export const useTickHistory = (symbol: string, count = 1000): TUseTickHistoryResult => {
    const [ticks, setTicks] = useState<TTick[]>([]);
    const [is_loading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [connectionStatus, setConnectionStatus] = useState<string>(() => connectionStatus$.getValue());

    useEffect(() => {
        const subscription = connectionStatus$.subscribe(status => {
            setConnectionStatus(status);
        });

        return () => subscription.unsubscribe();
    }, []);

    useEffect(() => {
        let cancelled = false;
        let historyPending = true;
        let messageSubscription: { unsubscribe: () => void } | null = null;
        let liveSubscriptionId: string | null = null;
        let liveSubscriptionOwned = false;
        const pendingTicks: TTick[] = [];
        const api = api_base?.api;

        setTicks([]);
        setError(null);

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

        // Buffer live ticks that arrive while history is loading.
        messageSubscription = api.onMessage().subscribe(({ data }: any) => {
            if (cancelled || data?.msg_type !== 'tick' || data?.tick?.symbol !== symbol) {
                return;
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

        const requestHistory = async (): Promise<any> => {
            let lastError: any = null;

            for (let attempt = 1; attempt <= HISTORY_ATTEMPTS; attempt++) {
                if (cancelled) return null;

                try {
                    const response: any = await (api as any).send({
                        ticks_history: symbol,
                        adjust_start_time: 1,
                        count: Math.min(Math.max(count, 1), MAX_HISTORY),
                        end: 'latest',
                        style: 'ticks',
                    });
                    if (!response?.error) return response;
                    lastError = response;
                } catch (e) {
                    lastError = e;
                }

                if (attempt < HISTORY_ATTEMPTS) await sleep(1000 * attempt);
            }

            throw lastError;
        };

        // Best-effort live subscription: AlreadySubscribed counts as success.
        // Only subscriptions we create are tracked for cleanup; AlreadySubscribed
        // means another component owns it and we must not forget it.
        const requestLive = async (): Promise<any> => {
            try {
                const response: any = await (api as any).send({ ticks: symbol, subscribe: 1 });
                if (response?.error) {
                    if (errorCode(response) === 'AlreadySubscribed') {
                        return null;
                    }
                    return response;
                }
                if (response?.subscription?.id) {
                    liveSubscriptionId = String(response.subscription.id);
                    liveSubscriptionOwned = true;
                    // If already cleaned up, forget immediately to avoid leaking.
                    if (cancelled) {
                        try { api.send({ forget: liveSubscriptionId }); } catch {}
                    }
                }
                return null;
            } catch (e) {
                if (errorCode(e) !== 'AlreadySubscribed') return e;
                return null;
            }
        };

        const load = async () => {
            const livePromise = requestLive();

            try {
                const history = await requestHistory();
                if (cancelled || !history) return;

                const prices: unknown[] = Array.isArray(history?.history?.prices) ? history.history.prices : [];
                const times: unknown[] = Array.isArray(history?.history?.times) ? history.history.times : [];

                const historyTicks = prices
                    .map((price, index) => parseTick(price, times[index]))
                    .filter((tick): tick is TTick => tick !== null);

                setTicks(mergeTicks(historyTicks, pendingTicks));
                historyPending = false;
                setIsLoading(false);

                const liveError = await livePromise;
                if (!cancelled && liveError) {
                    const code = errorCode(liveError);
                    setError(`Live ticks unavailable${code ? ` (${code})` : ''}`);
                }
            } catch (e: any) {
                if (cancelled) return;
                historyPending = false;
                const code = errorCode(e);
                const text = errorText(e);
                setError(`Unable to load tick history${code ? ` (${code})` : ''}${text ? `: ${text}` : ''}`);
                setIsLoading(false);
            }
        };

        void load();

        return () => {
            cancelled = true;
            messageSubscription?.unsubscribe();
            // Forget only subscriptions this hook instance created.
            // Never forget subscriptions owned by other components (AlreadySubscribed).
            if (liveSubscriptionOwned && liveSubscriptionId) {
                try { api.send({ forget: liveSubscriptionId }); } catch {}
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
