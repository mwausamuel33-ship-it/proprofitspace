/** @jest-environment jsdom */
import fs from 'fs';
import path from 'path';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MarketFeed, PayoutProvider, buildSnapshot, payoutRequestsFor } from '../../../../analysis-engine';
import { MockTransport } from '../../../../analysis-engine/testing/mock-transport';
import { AnalysisEnginePanels, toDigitStats } from '../engine-panels';
import { useAnalysisEngine } from '../use-analysis-engine';

const nowSec = () => Math.floor(Date.now() / 1000);
let seed = 4242;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
// 1000 ticks ending now; the last digit of every quote is random.
const makeHistory = (count = 1000) => {
    const end = nowSec();
    const times = Array.from({ length: count }, (_, i) => end - (count - 1 - i));
    const prices = times.map((_, i) => Number((100 + (i % 50) * 0.1 + Math.floor(rnd() * 10) / 100).toFixed(2)));
    return { history: { prices, times }, pip_size: 2 };
};
const prob = (c: string, b: number) => (c === 'DIGITOVER' ? (9 - b) / 10 : c === 'DIGITUNDER' ? b / 10 : c === 'DIGITMATCH' ? 0.1 : c === 'DIGITDIFF' ? 0.9 : 0.5);
const respondTo = (history: any) => async (req: any) =>
    req.ticks_history ? history : { proposal: { ask_price: 1, payout: 0.95 / prob(req.contract_type, Number(req.barrier)) } };
const liveTick = (epoch: number, symbol = 'R_100') => ({ epoch, quote: 100.01, pip_size: 2, symbol });

describe('useAnalysisEngine', () => {
    it('loads history, prices contracts and produces a snapshot', async () => {
        const t = new MockTransport();
        t.respond = respondTo(makeHistory());
        const { result, unmount } = renderHook(() => useAnalysisEngine({ transport: t, symbol: 'R_100', primaryWindow: 200, barrier: 5, throttleMs: 20 }));
        await waitFor(() => expect(result.current.snapshot?.ticks.size).toBe(1000));
        // History loaded but no live tick yet: STALE
        expect(result.current.snapshot?.status).toBe('STALE');
        t.push(liveTick(nowSec()));
        await waitFor(() => expect(result.current.snapshot?.status).toBe('LIVE'));
        await waitFor(() => expect(result.current.payoutsReady).toBe(true));
        expect(Object.keys(result.current.snapshot!.results).sort()).toEqual(['digitTransition', 'evenOdd', 'marketRegime', 'matchesDiffers', 'overUnder']);
        unmount();
    });

    it('reuses the running feed when the window or barrier changes', async () => {
        const t = new MockTransport();
        t.respond = respondTo(makeHistory());
        const { result, rerender, unmount } = renderHook((p: { barrier: number; w: number }) => useAnalysisEngine({ transport: t, symbol: 'R_100', primaryWindow: p.w, barrier: p.barrier, throttleMs: 20 }), {
            initialProps: { barrier: 5, w: 200 },
        });
        await waitFor(() => expect(result.current.snapshot?.ticks.size).toBe(1000));
        t.push(liveTick(nowSec()));
        await waitFor(() => expect(result.current.snapshot?.overUnder.barrier).toBe(5));
        rerender({ barrier: 3, w: 300 });
        await waitFor(() => expect(result.current.snapshot?.overUnder.barrier).toBe(3));
        expect(result.current.snapshot?.distribution.n).toBe(300);
        expect(t.subs).toHaveLength(1); // no new subscription
        unmount();
    });

    it('switches markets cleanly: the old subscription is cancelled, a new one starts', async () => {
        const t = new MockTransport();
        t.respond = respondTo(makeHistory());
        const { result, rerender, unmount } = renderHook((p: { symbol: string }) => useAnalysisEngine({ transport: t, symbol: p.symbol, primaryWindow: 200, barrier: 5, throttleMs: 20 }), {
            initialProps: { symbol: 'R_100' },
        });
        await waitFor(() => expect(result.current.snapshot?.market).toBe('R_100'));
        rerender({ symbol: 'R_50' });
        await waitFor(() => expect(result.current.snapshot?.market).toBe('R_50'));
        expect(t.subs[0].cancelled).toBe(true);
        expect(t.subs[1].request).toEqual({ ticks: 'R_50', subscribe: 1 });
        unmount();
        expect(t.subs[1].cancelled).toBe(true);
    });

    it('does not re-render on every tick', async () => {
        const t = new MockTransport();
        t.respond = respondTo(makeHistory());
        let renders = 0;
        const { result, unmount } = renderHook(() => {
            renders += 1;
            return useAnalysisEngine({ transport: t, symbol: 'R_100', primaryWindow: 200, barrier: 5, throttleMs: 60 });
        });
        await waitFor(() => expect(result.current.snapshot?.ticks.size).toBe(1000));
        // History loaded but no live tick yet: STALE. Push a live tick to reach LIVE.
        t.push(liveTick(nowSec()));
        await waitFor(() => expect(result.current.payoutsReady).toBe(true));
        const before = renders;
        const start = nowSec() + 1;
        await act(async () => {
            for (let i = 0; i < 300; i++) t.push(liveTick(start + i));
            await new Promise(r => setTimeout(r, 200));
        });
        expect(result.current.snapshot?.ticks.live).toBeGreaterThan(0);
        expect(renders - before).toBeLessThanOrEqual(6);
        unmount();
    });

    it('shows nothing and opens nothing without a transport', () => {
        const { result } = renderHook(() => useAnalysisEngine({ transport: null, symbol: 'R_100', primaryWindow: 200, barrier: 5 }));
        expect(result.current.snapshot).toBeNull();
    });
});

describe('payout connection gating', () => {
    const proposalRequests = (t: MockTransport) => t.requests.filter(r => r.proposal);

    it('prices STALE history when the socket is open but requests nothing while disconnected or reconnecting', async () => {
        const t = new MockTransport();
        t.respond = respondTo(makeHistory());
        const { result, unmount } = renderHook(() => useAnalysisEngine({ transport: t, symbol: 'R_100', primaryWindow: 200, barrier: 5, throttleMs: 20 }));

        // History loads and the feed is STALE (no live tick), but the socket is open:
        // historical analysis is available and real payouts may be priced.
        await waitFor(() => expect(result.current.snapshot?.ticks.size).toBe(1000));
        expect(result.current.snapshot?.status).toBe('STALE');
        await waitFor(() => expect(result.current.payoutsReady).toBe(true));
        expect(proposalRequests(t).length).toBeGreaterThan(0);

        const before = proposalRequests(t).length;
        t.set('closed');
        await waitFor(() => expect(result.current.snapshot?.ticks.size).toBe(1000));
        await new Promise(r => setTimeout(r, 50));
        expect(proposalRequests(t).length).toBe(before); // no proposals while disconnected
        expect(result.current.snapshot?.status).toBe('STALE'); // history still shown

        t.set('connecting');
        await new Promise(r => setTimeout(r, 50));
        expect(proposalRequests(t).length).toBe(before); // no proposals while reconnecting
        unmount();
    });

    it('does not request proposals before the socket is open', async () => {
        const t = new MockTransport();
        t.state = 'closed';
        t.respond = respondTo(makeHistory());
        const { result, unmount } = renderHook(() => useAnalysisEngine({ transport: t, symbol: 'R_100', primaryWindow: 200, barrier: 5, throttleMs: 20 }));

        await new Promise(r => setTimeout(r, 50));
        expect(proposalRequests(t)).toHaveLength(0);
        expect(result.current.snapshot?.ticks.size).toBe(0);
        expect(result.current.snapshot?.status).toBe('DISCONNECTED');

        t.set('open');
        await waitFor(() => expect(result.current.payoutsReady).toBe(true));
        expect(proposalRequests(t).length).toBeGreaterThan(0);
        unmount();
    });
});

describe('AnalysisEnginePanels', () => {
    const build = async (count: number, priced = true) => {
        const t = new MockTransport();
        t.respond = respondTo(makeHistory(count));
        const feed = new MarketFeed(t, 'R_100');
        feed.start();
        await new Promise(r => setTimeout(r, 0));
        // Push a live tick so status becomes LIVE (not STALE)
        feed.start(); // ensure start is called
        t.push(liveTick(nowSec()));
        await new Promise(r => setTimeout(r, 0));
        const payouts = new PayoutProvider(t, 'R_100');
        if (priced) await payouts.refresh(payoutRequestsFor(5));
        return buildSnapshot(feed, payouts.lookup, { primaryWindow: 200, barrier: 5 });
    };

    it('shows live status, tick counts, all 12 windows and honest NO TRADE reasons', async () => {
        const snapshot = await build(1000);
        const { container } = render(<AnalysisEnginePanels state={{ snapshot, payoutsReady: true, payoutError: null }} primaryWindow={200} barrier={5} />);
        expect(screen.getAllByText('LIVE').length).toBeGreaterThan(0);
        expect(screen.getByText(/1000\/1000 ticks/)).toBeTruthy();
        expect(container.querySelectorAll('.pps-ae__windows tbody tr')).toHaveLength(12);
        expect(container.querySelectorAll('.pps-ae__digits tbody tr')).toHaveLength(10);
        expect(screen.getAllByText('NO TRADE').length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Windows overlap/).length).toBeGreaterThan(0);
        expect(screen.getByText(/Nothing on this page places a trade/)).toBeTruthy();
    });

    it('contains none of the old invented fields or any trade button', async () => {
        const snapshot = await build(1000);
        const { container } = render(<AnalysisEnginePanels state={{ snapshot, payoutsReady: true, payoutError: null }} primaryWindow={200} barrier={5} />);
        // 'per stake' is allowed: it labels a measured out-of-sample result, not a recommendation
        expect(container.textContent).not.toMatch(/win rate:|recommended|max runs|trade now|AI analysis|signal idx|trade score|expected win rate|confidence/i);
        expect(container.querySelectorAll('button')).toHaveLength(0);
    });

    it('has loading, insufficient-data, unpriced and error states', async () => {
        const loading = render(<AnalysisEnginePanels state={{ snapshot: null, payoutsReady: false, payoutError: null }} primaryWindow={200} barrier={5} />);
        expect(screen.getByText(/Connecting to Deriv/)).toBeTruthy();
        loading.unmount();
        const few = await build(60, false);
        render(<AnalysisEnginePanels state={{ snapshot: few, payoutsReady: false, payoutError: 'contract not offered' }} primaryWindow={200} barrier={5} />);
        expect(screen.getByText(/Collecting ticks: 60 of the 200 needed/)).toBeTruthy();
        expect(screen.getByText(/Real payouts have not been priced/)).toBeTruthy();
        expect(screen.getAllByText('INSUFFICIENT EVIDENCE').length).toBeGreaterThan(0);
    });

    it('maps engine numbers to the existing digit circles', async () => {
        const snapshot = await build(1000);
        const stats = toDigitStats(snapshot);
        expect(stats).toHaveLength(10);
        expect(stats.reduce((s, d) => s + d.percentage, 0)).toBeCloseTo(100, 8);
    });
});

describe('analysis stays separate from trade execution', () => {
    const walk = (dir: string): string[] =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) return e.name === '__tests__' || e.name === 'testing' ? [] : walk(p);
            return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
        });
    it('no analysis file imports or uses the auto-trader', () => {
        const root = path.resolve(__dirname, '../../../..');
        const files = [...walk(path.join(root, 'analysis-engine')), ...walk(path.join(root, 'pages/analysis-tool/engine'))];
        expect(files.length).toBeGreaterThan(10);
        files.forEach(f => {
            const text = fs.readFileSync(f, 'utf8');
            const importsTrader = /from\s+['"][^'"]*(auto-?trader|signal-center|useAutoTrader)[^'"]*['"]/i.test(text);
            const usesTrader = /\bAutoTrader\b|\buseAutoTrader\b|\bonSignal\b|\.purchase\(|\.buy\(/.test(text);
            expect({ f, importsTrader, usesTrader }).toEqual({ f, importsTrader: false, usesTrader: false });
        });
    });
});
