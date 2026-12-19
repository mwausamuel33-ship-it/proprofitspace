import { DataStatus, SignalStatus, StrategyResult } from '../../../analysis-engine';
import type { AnalysisSnapshot } from '../../../analysis-engine';
import type { EngineState } from './use-analysis-engine';
import './engine-panels.scss';

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');
const pct = (x: number | null, d = 1) => (x === null ? 'n/a' : `${(x * 100).toFixed(d)}%`);
const fmtP = (p: number | null) => (p === null ? 'n/a' : p < 0.001 ? '< 0.001' : p.toFixed(3));

const SIGNAL_CLASS: Record<SignalStatus, string> = {
    'STRONG EVIDENCE': 'strong',
    'WEAK EVIDENCE': 'weak',
    'INSUFFICIENT EVIDENCE': 'insufficient',
    'NO TRADE': 'none',
};
const DATA_CLASS: Record<DataStatus, string> = { LIVE: 'live', RECONNECTING: 'reconnecting', STALE: 'stale', DISCONNECTED: 'disconnected' };

export const STATUS_MEANING: Record<SignalStatus, string> = {
    'STRONG EVIDENCE': 'A statistically significant imbalance, confirmed in longer windows, whose rule also beat break-even out-of-sample. It is evidence, not a guarantee.',
    'WEAK EVIDENCE': 'A significant imbalance, but not confirmed strongly enough to rely on.',
    'INSUFFICIENT EVIDENCE': 'Not enough clean, continuous data to judge.',
    'NO TRADE': 'No validated edge. This is the normal result for random digits.',
};

const WINDOW_ROLE = (w: number) => (w <= 50 ? 'Immediate' : w <= 200 ? 'Primary' : w <= 500 ? 'Confirmation' : 'Long-term');

/** Digit rows in the shape the existing DigitCircles component expects, from engine numbers only. */
export const toDigitStats = (snapshot: AnalysisSnapshot) =>
    snapshot.distribution.rows.map(r => ({ digit: r.digit, percentage: r.share * 100, is_hot: false, is_cold: false, streak: 0 }));

export const StatusBar = ({ snapshot }: { snapshot: AnalysisSnapshot }) => {
    const t = snapshot.ticks;
    return (
        <div className='pps-ae__statusbar'>
            <span className={cx('pps-ae__badge', `pps-ae__badge--${DATA_CLASS[snapshot.status]}`)}>{snapshot.status}</span>
            {snapshot.loading && <span className='pps-ae__muted'>Collecting ticks...</span>}
            <span>
                {t.size}/1000 ticks <span className='pps-ae__muted'>({t.history} history, {t.live} live)</span>
            </span>
            {snapshot.latest && (
                <span>
                    Latest {snapshot.latest.quote} <span className='pps-ae__muted'>digit</span> <b>{snapshot.latest.digit}</b>
                </span>
            )}
            <span className='pps-ae__muted'>
                gaps {t.gapsSeen} · rejected: {t.counters.duplicate} duplicate, {t.counters.outOfOrder} out of order, {t.counters.invalid} invalid
            </span>
        </div>
    );
};

export const WindowTable = ({ snapshot, barrier, primaryWindow }: { snapshot: AnalysisSnapshot; barrier: number; primaryWindow: number }) => (
    <div className='pps-ae__table-wrap'>
        <table className='pps-ae__table pps-ae__windows'>
            <thead>
                <tr>
                    <th>Window</th><th>Role</th><th>Ticks</th><th>Even</th><th>Odd</th>
                    <th>Under {barrier}</th><th>= {barrier}</th><th>Over {barrier}</th><th>Most frequent</th><th>Chi-square p</th>
                </tr>
            </thead>
            <tbody>
                {snapshot.windows.map(w => (
                    <tr key={w.window} className={cx(w.window === primaryWindow && 'is-primary', !w.complete && 'is-partial')}>
                        <td>{w.window}</td>
                        <td>{WINDOW_ROLE(w.window)}</td>
                        <td>{w.complete ? w.n : `${w.n}/${w.window}`}</td>
                        <td>{w.n ? pct(w.evenShare) : '-'}</td>
                        <td>{w.n ? pct(w.oddShare) : '-'}</td>
                        <td>{w.n ? pct(w.underShare) : '-'}</td>
                        <td>{w.n ? pct(w.equalShare) : '-'}</td>
                        <td>{w.n ? pct(w.overShare) : '-'}</td>
                        <td>{w.mostFrequent.length ? w.mostFrequent.join(', ') : '-'}</td>
                        <td>{w.n ? fmtP(w.chiSquareP) : '-'}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

export const ResultCard = ({ title, result }: { title: string; result: StrategyResult }) => {
    const e = result.evidence;
    const h = result.historical;
    const picked = result.distribution.find(d => d.label === result.label);
    const isRegime = result.strategy === 'MarketRegime';
    return (
        <div className='pps-ae__card'>
            <div className='pps-ae__card-head'>
                <h4>{title}</h4>
                <span className={cx('pps-ae__badge', `pps-ae__badge--${SIGNAL_CLASS[result.status]}`)}>{result.status}</span>
            </div>
            {result.label && <p className='pps-ae__pick'>{isRegime ? result.label.replace(/_/g, ' ') : result.label}</p>}
            <dl className='pps-ae__facts'>
                {picked && (
                    <div>
                        <dt>Observed vs fair</dt>
                        <dd>
                            {pct(picked.observed)} vs {pct(picked.expected)} ({picked.count}/{picked.n})
                            {e.confidenceInterval && ` · 95% interval ${pct(e.confidenceInterval.low)} to ${pct(e.confidenceInterval.high)}`}
                        </dd>
                    </div>
                )}
                {!isRegime && (
                    <div>
                        <dt>Significance</dt>
                        <dd>
                            p {fmtP(e.pValue)} · adjusted {fmtP(e.adjustedP)} across {e.testsInFamily} tests
                            {e.omnibusP !== null && ` · whole-distribution p ${fmtP(e.omnibusP)}`}
                        </dd>
                    </div>
                )}
                {!isRegime && (
                    <div>
                        <dt>Win probability</dt>
                        <dd>
                            {result.estimatedProbability === null ? 'n/a' : `estimated ${pct(result.estimatedProbability)}`}
                            {' · '}
                            {result.breakEvenProbability === null ? 'break-even unknown (payout not priced)' : `break-even ${pct(result.breakEvenProbability)}`}
                        </dd>
                    </div>
                )}
                {!isRegime && (
                    <div>
                        <dt>Longer windows</dt>
                        <dd>
                            {result.windowAgreement.tested
                                ? `${result.windowAgreement.agreeing} of ${result.windowAgreement.tested} agree (${result.windowAgreement.windows.map(w => `${w.window}: ${pct(w.share)} p=${fmtP(w.pValue)}`).join(', ')})`
                                : 'not enough ticks'}
                        </dd>
                    </div>
                )}
                {!isRegime && (
                    <div>
                        <dt>Out-of-sample test</dt>
                        <dd>
                            {h.trades
                                ? `${h.trades} trades, win rate ${pct(h.winRate)}${h.meanReturn !== null ? `, average ${pct(h.meanReturn)} per stake` : ''}${h.returnCI && h.trades >= 30 ? ` (95% interval ${pct(h.returnCI.low)} to ${pct(h.returnCI.high)})` : ''}`
                                : 'no out-of-sample trades'}
                        </dd>
                    </div>
                )}
                <div>
                    <dt>Sample</dt>
                    <dd>
                        {result.observations} ticks · window {result.window} · needs {result.sample.minimum}
                    </dd>
                </div>
            </dl>
            <ul className='pps-ae__why'>
                {result.explanation.map((line, i) => (
                    <li key={i}>{line}</li>
                ))}
            </ul>
        </div>
    );
};

const SideBar = ({ parts }: { parts: { label: string; share: number; tone: string }[] }) => (
    <div className='pps-ae__bar'>
        {parts.map(p => (
            <div key={p.label} className={cx('pps-ae__bar-part', `pps-ae__bar-part--${p.tone}`)} style={{ width: `${Math.max(p.share * 100, 1)}%` }}>
                <span>{p.label} {pct(p.share)}</span>
            </div>
        ))}
    </div>
);

export const EvenOddPanel = ({ snapshot }: { snapshot: AnalysisSnapshot }) => {
    const eo = snapshot.evenOdd;
    return (
        <section className='pps-ae__section'>
            <h3>Even / Odd</h3>
            <SideBar parts={[{ label: 'Even', share: eo.even.share, tone: 'a' }, { label: 'Odd', share: eo.odd.share, tone: 'b' }]} />
            <p className='pps-ae__muted'>
                Even {pct(eo.even.share)} (95% interval {pct(eo.even.ci.low)} to {pct(eo.even.ci.high)}) against 50% expected; exact test p {fmtP(eo.even.pValue)} over {eo.n} ticks.
            </p>
            <ResultCard title='Even / Odd signal' result={snapshot.results.evenOdd} />
        </section>
    );
};

export const OverUnderPanel = ({ snapshot, barrier }: { snapshot: AnalysisSnapshot; barrier: number }) => {
    const ou = snapshot.overUnder;
    return (
        <section className='pps-ae__section'>
            <h3>Over / Under (barrier {barrier})</h3>
            <SideBar
                parts={[
                    { label: `Under ${barrier}`, share: ou.under.share, tone: 'a' },
                    { label: `= ${barrier}`, share: ou.equal.share, tone: 'neutral' },
                    { label: `Over ${barrier}`, share: ou.over.share, tone: 'b' },
                ]}
            />
            <p className='pps-ae__muted'>
                Fair shares: under {pct(ou.under.expected)}, equal {pct(ou.equal.expected)}, over {pct(ou.over.expected)}. The barrier digit wins neither side. Whole-distribution p {fmtP(ou.chiSquare.pValue)}.
            </p>
            <ResultCard title='Over / Under signal' result={snapshot.results.overUnder} />
        </section>
    );
};

export const MatchesDiffersPanel = ({ snapshot }: { snapshot: AnalysisSnapshot }) => {
    const d = snapshot.distribution;
    return (
        <section className='pps-ae__section'>
            <h3>Matches / Differs</h3>
            <div className='pps-ae__table-wrap'>
                <table className='pps-ae__table pps-ae__digits'>
                    <thead>
                        <tr><th>Digit</th><th>Count</th><th>Matches</th><th>Differs</th><th>Fair</th><th>p</th><th>Adjusted p</th></tr>
                    </thead>
                    <tbody>
                        {d.rows.map(r => (
                            <tr key={r.digit} className={cx(d.mostFrequent.includes(r.digit) && 'is-top', d.leastFrequent.includes(r.digit) && 'is-low')}>
                                <td>{r.digit}</td>
                                <td>{r.count}</td>
                                <td>{pct(r.share)}</td>
                                <td>{pct(1 - r.share)}</td>
                                <td>{pct(r.expected)}</td>
                                <td>{fmtP(r.pValue)}</td>
                                <td>{fmtP(r.adjustedP)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className='pps-ae__muted'>
                Most frequent: {d.mostFrequent.join(', ') || '-'} · 2nd most: {d.secondMostFrequent.join(', ') || '-'} · 2nd least: {d.secondLeastFrequent.join(', ') || '-'} · least: {d.leastFrequent.join(', ') || '-'}. Ties are shown together.
            </p>
            <ResultCard title='Matches / Differs signal' result={snapshot.results.matchesDiffers} />
        </section>
    );
};

export const RegimePanel = ({ snapshot }: { snapshot: AnalysisSnapshot }) => {
    const info = snapshot.results.marketRegime.regime;
    return (
        <section className='pps-ae__section'>
            <h3>Market regime and digit transitions</h3>
            <div className='pps-ae__grid'>
                <ResultCard title='Market regime' result={snapshot.results.marketRegime} />
                <ResultCard title='Digit transitions' result={snapshot.results.digitTransition} />
            </div>
            {info && (
                <p className='pps-ae__muted'>
                    Short window p {fmtP(info.shortChiSquareP)} · long window p {fmtP(info.longChiSquareP)} · older vs newer half p {fmtP(info.halvesHomogeneityP)} · too-uniform p {fmtP(info.lowVariationP)}
                </p>
            )}
        </section>
    );
};

export const AnalysisEnginePanels = ({ state, primaryWindow, barrier }: { state: EngineState; primaryWindow: number; barrier: number }) => {
    const { snapshot, payoutsReady, payoutError } = state;
    if (!snapshot) return <div className='pps-ae__note'>Connecting to Deriv and loading ticks...</div>;
    return (
        <div className='pps-ae'>
            <StatusBar snapshot={snapshot} />
            {snapshot.error && <div className='pps-ae__note pps-ae__note--error'>Data problem: {snapshot.error}</div>}
            {snapshot.ticks.size < primaryWindow && !snapshot.error && (
                <div className='pps-ae__note'>Collecting ticks: {snapshot.ticks.size} of the {primaryWindow} needed for this window.</div>
            )}
            {!payoutsReady && (
                <div className='pps-ae__note'>
                    Real payouts have not been priced yet, so no signal can be judged for profitability.{payoutError ? ` (${payoutError})` : ''}
                </div>
            )}
            <section className='pps-ae__section'>
                <h3>Windows</h3>
                <WindowTable snapshot={snapshot} barrier={barrier} primaryWindow={primaryWindow} />
            </section>
            <EvenOddPanel snapshot={snapshot} />
            <OverUnderPanel snapshot={snapshot} barrier={barrier} />
            <MatchesDiffersPanel snapshot={snapshot} />
            <RegimePanel snapshot={snapshot} />
            <section className='pps-ae__section'>
                <h3>What the statuses mean</h3>
                <dl className='pps-ae__legend'>
                    {(Object.keys(STATUS_MEANING) as SignalStatus[]).map(s => (
                        <div key={s}>
                            <dt><span className={cx('pps-ae__badge', `pps-ae__badge--${SIGNAL_CLASS[s]}`)}>{s}</span></dt>
                            <dd>{STATUS_MEANING[s]}</dd>
                        </div>
                    ))}
                </dl>
            </section>
            <p className='pps-ae__disclaimer'>
                Analysis only. Nothing on this page places a trade or sends a signal to the auto-trader. These digits are random: a significant imbalance is evidence about the past, not a guarantee about the next tick.
            </p>
        </div>
    );
};
