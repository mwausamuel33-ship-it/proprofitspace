import { useEffect, useRef, useState } from 'react';
import {
    AnalysisSettings, AnalysisSnapshot, DataStatus, DerivTransport, MarketFeed, PayoutProvider, buildSnapshot, payoutRequestsFor,
} from '../../../analysis-engine';

export type EngineState = {
    snapshot: AnalysisSnapshot | null;
    payoutsReady: boolean; // real payouts have been priced for the even/odd contracts
    payoutError: string | null;
};

const EMPTY: EngineState = { snapshot: null, payoutsReady: false, payoutError: null };

/**
 * Runs one market's feed and turns it into throttled analysis snapshots.
 * Analysis only: nothing here places, queues or triggers a trade.
 */
export const useAnalysisEngine = (options: {
    transport: DerivTransport | null;
    symbol: string;
    primaryWindow: number;
    barrier: number;
    throttleMs?: number;
}): EngineState => {
    const { transport, symbol, primaryWindow, barrier, throttleMs = 1500 } = options;
    const [state, setState] = useState<EngineState>(EMPTY);
    const settings = useRef<AnalysisSettings>({ primaryWindow, barrier });
    const actions = useRef<{ rebuild: () => void; price: () => void } | null>(null);

    // New window or barrier: reuse the running feed, just rebuild (and price the new barrier's contracts).
    useEffect(() => {
        settings.current = { primaryWindow, barrier };
        actions.current?.price();
        actions.current?.rebuild();
    }, [primaryWindow, barrier]);

    useEffect(() => {
        if (!transport || !symbol) {
            setState(EMPTY);
            return undefined;
        }
        const feed = new MarketFeed(transport, symbol);
        const payouts = new PayoutProvider(transport, symbol);
        let disposed = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let lastRun = 0;

        const compute = () => {
            timer = null;
            if (disposed) return;
            lastRun = Date.now();
            setState({
                snapshot: buildSnapshot(feed, payouts.lookup, settings.current),
                payoutsReady: payouts.lookup('DIGITEVEN', null) !== null,
                payoutError: payouts.lastError,
            });
        };
        // At most one snapshot per `throttleMs`, however many ticks arrive.
        const schedule = (immediate = false) => {
            if (disposed || timer !== null) return;
            timer = setTimeout(compute, immediate ? 0 : Math.max(0, throttleMs - (Date.now() - lastRun)));
        };
        const price = () => {
            // Payout proposals need the Deriv API socket, not just historical data.
            // A STALE feed may still show analysis from retained history, but no
            // proposal may be requested while the socket is closing/reconnecting.
            if (!feed.isSocketOpen()) return;
            void payouts.refresh(payoutRequestsFor(settings.current.barrier)).then(() => schedule(true));
        };
        actions.current = { rebuild: () => schedule(true), price };

        let priced = false;
        let lastPricedStatus: DataStatus | null = null;
        let wasSocketOpen = false;
        feed.subscribe(() => {
            schedule();
            const socketOpen = feed.isSocketOpen();
            if (socketOpen) {
                // Price on the first usable connection and again whenever the
                // connection recovers after a drop (the status alone may stay STALE).
                if (!wasSocketOpen || !priced || feed.status() !== lastPricedStatus) {
                    wasSocketOpen = true;
                    priced = true;
                    lastPricedStatus = feed.status();
                    price();
                }
            } else {
                wasSocketOpen = false;
            }
        });
        feed.start();
        schedule(true);
        const watchdog = setInterval(() => schedule(), 2000); // the age of the newest tick changes the status by itself
        const repricing = setInterval(price, 300000);

        return () => {
            disposed = true;
            if (timer !== null) clearTimeout(timer);
            clearInterval(watchdog);
            clearInterval(repricing);
            actions.current = null;
            feed.stop();
        };
    }, [transport, symbol, throttleMs]);

    return state;
};
