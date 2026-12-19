/** Analysis Tool widgets: digit circles with tick-window tabs, and per-strategy market suggestions. */
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import '@/styles/pps-theme.scss';
import { AccuAnalyzer } from './accumulator';
import { AppClient, digitOf } from './api-client';
import { Candidate, DEFAULT_ENGINE, SignalEngine, ContractKind, Family } from './signal-engine';
import { toExecutionSignal, ExecutionFamily, resolveExecutionOutcome } from './execution-signal';
import { useSignalBotRunner, TRunOptions } from '@/hooks/use-signal-bot-runner';
import './analysis-widgets.scss';

export const ANALYSIS_MARKETS = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V',
  'JD10', 'JD25', 'JD50', 'JD75', 'JD100',
];
export const WINDOW_TABS = [10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];

/** Volatility (plain and 1s) and Jump indices only. */
export const isAnalysisMarket = (s: string) => /^(R_\d+|1HZ\d+V|JD\d+)$/.test(s);
export const marketOrder = (s: string) => {
  const n = Number((s.match(/\d+/) || ['0'])[0]);
  return (s.startsWith('R_') ? 0 : s.startsWith('1HZ') ? 1000 : 2000) + n;
};
export const marketName = (s: string) => {
  const v = s.match(/^R_(\d+)$/), h = s.match(/^1HZ(\d+)V$/), j = s.match(/^JD(\d+)$/);
  return v ? `Volatility ${v[1]}` : h ? `Volatility ${h[1]} (1s)` : j ? `Jump ${j[1]}` : s;
};

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

type DigitStat = { digit: number; percentage: number; is_hot: boolean; is_cold: boolean; streak: number };
const RADIUS = 21;
const CIRC = 2 * Math.PI * RADIUS;

/** Digits 0-9 as circles: digit and percentage inside, ring = share relative to the most frequent digit
 *  (as in Deriv's digit stats), green = most frequent, red = least frequent, pointer = latest digit. */
export const DigitCircles = ({ stats, current, window: win, onWindow }: {
  stats: DigitStat[]; current: number | null; window: number; onWindow: (n: number) => void;
}) => {
  const max = Math.max(...stats.map((s) => s.percentage), 0.0001);
  const order = [...stats].sort((a, b) => b.percentage - a.percentage || a.digit - b.digit).map((s) => s.digit);
  const rank: Record<number, string> = {};
  if (order.length >= 4 && Math.max(...stats.map((s) => s.percentage)) > 0) {
    rank[order[0]] = 'is-top1';
    rank[order[1]] = 'is-top2';
    rank[order[order.length - 2]] = 'is-low2';
    rank[order[order.length - 1]] = 'is-low1';
  }
  return (
    <div className='pps-dg'>
      <div className='pps-dg__tabs' role='tablist' aria-label='Ticks window'>
        {WINDOW_TABS.map((w) => (
          <button key={w} role='tab' aria-selected={w === win} className={cx('pps-dg__tab', w === win && 'is-active')} onClick={() => onWindow(w)}>{w}</button>
        ))}
      </div>
      <div className='pps-dg__grid'>
        {stats.map((s) => (
          <div key={s.digit} className={cx('pps-dg__item', rank[s.digit], s.digit === current && 'is-current')}>
            <svg className='pps-dg__ring' viewBox='0 0 48 48' aria-hidden='true'>
              <circle className='pps-dg__track' cx='24' cy='24' r={RADIUS} />
              <circle className='pps-dg__bar' cx='24' cy='24' r={RADIUS} strokeDasharray={`${(s.percentage / max) * CIRC} ${CIRC}`} />
            </svg>
            <span className='pps-dg__digit'>{s.digit}</span>
            <span className='pps-dg__pct'>{s.percentage.toFixed(1)}%</span>
          </div>
        ))}
      </div>
      <div className='pps-dg__key' aria-label='Colour key'>
        <span><i className='is-top1' />Most frequent</span>
        <span><i className='is-top2' />2nd most</span>
        <span><i className='is-low2' />2nd least</span>
        <span><i className='is-low1' />Least frequent</span>
      </div>
      <p className='pps-dg__legend'>Last {win} ticks. The arrow marks the latest digit.</p>
    </div>
  );
};

export type Item = {
  market: string;
  title: string;
  detail: string;
  good: boolean;
  windowAgreement: string;
  historicalBias: string;
  statisticalEvidence: string;
  marketRegime: string;
  suggestedContract: string;
  evidenceQuality: string;
  // Execution-relevant data from Candidate
  candidate: Candidate;
  // Over 1 entry bots are a distinct bot even when the underlying candidate is Over/Under.
  executionFamily: ExecutionFamily;
  // Raw Deriv symbol for execution; display names are UI-only and must not reach the bot.
  symbol: string;
  // Automatic barrier selection for Over/Under
  selectedBarrier?: number;
  selectedContract?: ContractKind;
  barrierSelectionReason?: string;
};
export type Suggest = { overunder: Item[]; evenodd: Item[]; matchesdiffers: Item[]; over1: Item[]; accu: Item[] };

const cdf = (z: number) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};

const fmtP = (p: number) => p < 0.001 ? '< 0.001' : p.toFixed(3);
const top = <T,>(a: T[], n = 3) => a.slice(0, n);
const byStrength = (a: Candidate, b: Candidate) => b.aligned - a.aligned || b.meanZ - a.meanZ;

const SAFE_OVER = [1, 2, 3];
const SAFE_UNDER = [9, 8, 7, 6];

const isSafe = (c: Candidate) =>
  c.family === 'overunder' && ((c.contract === 'DIGITOVER' && SAFE_OVER.includes(c.barrier as number)) || (c.contract === 'DIGITUNDER' && SAFE_UNDER.includes(c.barrier as number)));

/** Select the best barrier for Over/Under execution based on statistical evidence.
 * Evaluates eligible safer barriers using the same market data and analysis window. */
function selectBestBarrier(candidates: Candidate[], trigger: Candidate): { barrier: number; contract: ContractKind; reason: string } | null {
  const dir = trigger.contract === 'DIGITOVER' ? 'over' : 'under';
  const eligibleBarriers = dir === 'over' ? SAFE_OVER : SAFE_UNDER;
  const targetContract = dir === 'over' ? 'DIGITOVER' : 'DIGITUNDER';

  // Filter candidates for this market, direction, and eligible barriers with full window alignment
  const eligible = candidates.filter((c) =>
    c.family === 'overunder' &&
    c.contract === targetContract &&
    eligibleBarriers.includes(c.barrier as number) &&
    c.aligned === (candidates[0]?.zs?.length ?? DEFAULT_ENGINE.windows.length)
  );

  if (eligible.length === 0) return null;

  // Rank by: aligned windows (all should be equal), then confidence, then meanZ, then theoretical probability
  eligible.sort((a, b) =>
    b.confidence - a.confidence ||
    b.meanZ - a.meanZ ||
    b.p - a.p
  );

  const best = eligible[0];
  const reason = `Selected ${best.label} (z=${best.meanZ.toFixed(2)}, confidence=${best.confidence}%, p=${(best.p * 100).toFixed(1)}%) as strongest eligible barrier. ` +
    `${eligible.length} eligible barriers evaluated: ${eligible.map((e) => e.label).join(', ')}.`;

  return { barrier: best.barrier as number, contract: best.contract, reason };
}

/** Pure: turn the analysed markets into per-strategy suggestions. */
export function buildSuggestions(engine: SignalEngine, acc: AccuAnalyzer, freqs: Record<string, number[]>, markets: string[]): Suggest {
  const all = markets.flatMap((m) => engine.analyze(m));
  const full = DEFAULT_ENGINE.windows.length;

  const ou = all.filter((c) => c.family === 'overunder' && c.barrier === 5).sort(byStrength);
  const overunder = top(ou).map((c) => {
    const windowAgreement = `${c.aligned}/${full} windows agree`;
    const historicalBias = `${(c.meanZ > 0 ? '+' : '')}${c.meanZ.toFixed(2)} z-score`;
    const statisticalEvidence = `p ${fmtP(1 - cdf(Math.abs(c.meanZ)))} (${c.confidence}% confidence)`;
    const marketRegime = c.recent >= c.p ? 'Momentum aligned' : 'Momentum opposed';
    const suggestedContract = c.contract === 'DIGITOVER' ? 'Over 1, 2 or 3' : 'Under 6, 7, 8 or 9';
    const evidenceQuality = c.aligned === full ? 'Strong' : 'Weak';

    // Automatic best barrier selection
    const allCandidates = engine.analyze(c.market);
    const barrierSelection = selectBestBarrier(allCandidates, c);

    return {
      market: marketName(c.market),
      title: c.contract === 'DIGITOVER' ? 'Over 5 bias: trade Over 1 or Over 2' : 'Under 5 bias: trade Under 8 or Under 7',
      detail: `${windowAgreement}, ${historicalBias}, ${statisticalEvidence}, ${marketRegime}`,
      good: c.aligned === full,
      windowAgreement,
      historicalBias,
      statisticalEvidence,
      marketRegime,
      suggestedContract,
      evidenceQuality,
      candidate: c,
      executionFamily: c.family,
      symbol: c.market,
      selectedBarrier: barrierSelection?.barrier,
      selectedContract: barrierSelection?.contract,
      barrierSelectionReason: barrierSelection?.reason,
    };
  });

  const eo = all.filter((c) => c.family === 'evenodd').sort(byStrength);
  const evenodd = top(eo).map((c) => {
    const f = freqs[c.market] ?? [], tot = f.reduce((a, b) => a + b, 0) || 1;
    const topDigit = f.indexOf(Math.max(...f)), topPct = (Math.max(...f) / tot) * 100;
    const windowAgreement = `${c.aligned}/${full} windows agree`;
    const historicalBias = `${c.label} favoured (${c.meanZ > 0 ? '+' : ''}${c.meanZ.toFixed(2)} z)`;
    const statisticalEvidence = `p ${fmtP(1 - cdf(Math.abs(c.meanZ)))} (${c.confidence}% confidence)`;
    const marketRegime = c.recent >= 0.5 ? 'Recent momentum aligned' : 'Recent momentum opposed';
    const suggestedContract = c.contract === 'DIGITEVEN' ? 'Even' : 'Odd';
    const evidenceQuality = c.aligned === full ? 'Strong' : 'Weak';
    return {
      market: marketName(c.market),
      title: `${c.label} favoured: suggested ${topPct >= 12 ? '15+ runs' : '4-6 runs'}`,
      detail: `${windowAgreement}, ${historicalBias}, ${statisticalEvidence}, ${marketRegime}; top digit ${topDigit} at ${topPct.toFixed(1)}%`,
      good: c.aligned === full,
      windowAgreement,
      historicalBias,
      statisticalEvidence,
      marketRegime,
      suggestedContract,
      evidenceQuality,
      candidate: c,
      executionFamily: c.family,
      symbol: c.market,
    };
  });

  const md = all.filter((c) => c.family === 'matchesdiffers').sort(byStrength);
  const matchesdiffers = top(md).map((c) => {
    const windowAgreement = `${c.aligned}/${full} windows agree`;
    const historicalBias = `${c.label} (${c.meanZ > 0 ? '+' : ''}${c.meanZ.toFixed(2)} z)`;
    const statisticalEvidence = `p ${fmtP(1 - cdf(Math.abs(c.meanZ)))} (${c.confidence}% confidence)`;
    const marketRegime = c.recent >= c.p ? 'Recent momentum aligned' : 'Recent momentum opposed';
    const suggestedContract = c.contract === 'DIGITMATCH' ? `Match ${c.barrier}` : `Differs ${c.barrier}`;
    const evidenceQuality = c.aligned === full ? 'Strong' : 'Weak';
    return {
      market: marketName(c.market),
      title: c.label,
      detail: `${windowAgreement}, ${historicalBias}, ${statisticalEvidence}, ${marketRegime}`,
      good: c.aligned === full,
      windowAgreement,
      historicalBias,
      statisticalEvidence,
      marketRegime,
      suggestedContract,
      evidenceQuality,
      candidate: c,
      executionFamily: c.family,
      symbol: c.market,
    };
  });

  const o1 = all.filter((c) => c.contract === 'DIGITOVER' && c.barrier === 1).sort(byStrength);
  const over1 = top(o1).map((c) => {
    const windowAgreement = `${c.aligned}/${full} windows agree`;
    const historicalBias = `Over 1 bias (${c.meanZ > 0 ? '+' : ''}${c.meanZ.toFixed(2)} z)`;
    const statisticalEvidence = `p ${fmtP(1 - cdf(Math.abs(c.meanZ)))} (${c.confidence}% confidence)`;
    const marketRegime = c.recent >= c.p ? 'Momentum aligned' : 'Momentum opposed';
    const suggestedContract = 'Over 1 (entry on 4,7,9)';
    const evidenceQuality = c.aligned === full ? 'Strong' : 'Weak';
    return {
      market: marketName(c.market),
      title: 'Over 1: enter on last digit 4, 7 or 9, 3 runs, recover with Over 3',
      detail: `${windowAgreement}, ${historicalBias}, ${statisticalEvidence}, ${marketRegime}`,
      good: c.aligned === full,
      windowAgreement,
      historicalBias,
      statisticalEvidence,
      marketRegime,
      suggestedContract,
      evidenceQuality,
      candidate: c,
      executionFamily: 'over1' as ExecutionFamily,
      symbol: c.market,
    };
  });

  const calm = markets.map((m) => ({ m, c: acc.calm(m) })).filter((x) => x.c).sort((a, b) => b.c!.score - a.c!.score);
  const accu = top(calm).map((x): Item => ({
    market: marketName(x.m),
    title: 'Calmest market for accumulators',
    detail: `calm ${x.c!.score}/100${x.c!.spike ? ' (recent spike - wait)' : ''}`,
    good: !!x.c!.ok,
    windowAgreement: 'N/A',
    historicalBias: 'N/A',
    statisticalEvidence: `Calm score: ${x.c!.score}/100`,
    marketRegime: x.c!.spike ? 'Recent spike detected' : 'Calm regime',
    suggestedContract: 'Accumulator',
    evidenceQuality: x.c!.ok ? 'Strong' : 'Weak',
    executionFamily: 'accumulator',
    symbol: x.m,
    candidate: null as any, // Accumulators use different structure
  }));

  return { overunder, evenodd, matchesdiffers, over1, accu };
}

/** Polls tick history (no live subscriptions) every 30s for all analysis markets. */
export function useSuggestions() {
  const client = useMemo(() => new AppClient(), []);
  const engine = useMemo(() => new SignalEngine({ ...DEFAULT_ENGINE, markets: ANALYSIS_MARKETS }), []);
  const acc = useMemo(() => new AccuAnalyzer(), []);
  const freqs = useRef<Record<string, number[]>>({});
  const [data, setData] = useState<Suggest | null>(null);
  const [status, setStatus] = useState('Loading market data...');

  useEffect(() => {
    let alive = true;
    const loadAll = async () => {
      if (!client.ready()) { setStatus('Waiting for the connection...'); return; }
      let ok = 0;
      const queue = [...ANALYSIS_MARKETS];
      const worker = async () => {
        for (;;) {
          const m = queue.shift();
          if (!m || !alive) return;
          try {
            const h = await client.history(m, 1000);
            const ds = h.prices.map((p) => digitOf(p, h.pip));
            engine.bootstrap(m, ds);
            engine.refresh(m);
            acc.bootstrap(m, h.prices);
            const f = new Array(10).fill(0);
            ds.forEach((d) => { f[d]++; });
            freqs.current[m] = f;
            ok++;
          } catch { /* market not offered on this account - skip */ }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (!alive) return;
      setData(buildSuggestions(engine, acc, freqs.current, ANALYSIS_MARKETS));
      setStatus(ok ? `Updated ${new Date().toLocaleTimeString()} from ${ok} markets` : 'No market data yet');
    };
    loadAll();
    const iv = setInterval(() => {
      if (!document.hidden) loadAll();
    }, 60000);
    return () => { alive = false; clearInterval(iv); };
  }, [client, engine, acc]);

  return { data, status };
}

/** Recommendation execution settings modal - allows trader to configure trade parameters before running. */
const RecommendationExecutionSettings = ({
  item,
  market,
  onRun,
  onCancel,
}: {
  item: Item;
  market: string;
  onRun: (settings: TRunOptions, barrier: number, contract: string) => void;
  onCancel: () => void;
}) => {
  const [settings, setSettings] = useState<TRunOptions>({
    stake: 0.5,
    maxRuns: item.candidate?.family === 'overunder' ? 3 : item.candidate?.family === 'evenodd' ? 6 : 5,
    maxRecovery: 3,
    takeProfit: 5,
    stopLoss: 10,
    martingale: 2,
    recoveryBarrier: item.selectedBarrier ? (item.selectedContract === 'DIGITOVER' ? 3 : 6) : 5,
    duration: 1,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Determine the entry contract and barrier for this recommendation
  const entryContract = item.selectedContract || item.candidate.contract;
  const entryBarrier = item.selectedBarrier ?? item.candidate.barrier;

  useEffect(() => {
    const newErrors: Record<string, string> = {};
    if (settings.stake < 0.35) newErrors.stake = 'Minimum stake is 0.35';
    if (settings.maxRuns < 1) newErrors.maxRuns = 'Minimum 1 run';
    if (settings.maxRecovery < 0) newErrors.maxRecovery = 'Cannot be negative';
    if (settings.takeProfit < 0) newErrors.takeProfit = 'Cannot be negative';
    if (settings.stopLoss < 0) newErrors.stopLoss = 'Cannot be negative';
    if (settings.martingale < 1) newErrors.martingale = 'Minimum 1';
    if (entryContract === 'DIGITOVER' || entryContract === 'DIGITUNDER') {
      if ((settings.recoveryBarrier ?? 0) < 0 || (settings.recoveryBarrier ?? 0) > 9) {
        newErrors.recoveryBarrier = 'Barrier must be 0-9';
      }
    }
    if (settings.duration < 1) newErrors.duration = 'Minimum 1 tick';
    setErrors(newErrors);
  }, [settings, entryContract]);

  const hasErrors = Object.keys(errors).length > 0;
  const isEvenOdd = entryContract === 'DIGITEVEN' || entryContract === 'DIGITODD';
  const isMatchDiffers = entryContract === 'DIGITMATCH' || entryContract === 'DIGITDIFF';
  const isOverUnder = entryContract === 'DIGITOVER' || entryContract === 'DIGITUNDER';

  const handleChange = (key: keyof TRunOptions, value: number) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasErrors) return;
    onRun(settings, entryBarrier ?? 5, entryContract);
  };

  return (
    <div className='pps-rec-exec-settings pps-signal-card--glass'>
      <div className='pps-rec-exec-settings__header'>
        <h3>Execution Settings</h3>
        <span className='pps-rec-exec-settings__signal-info'>
          {item.market} · {entryContract} {entryBarrier ?? ''}
        </span>
      </div>

      <form onSubmit={handleSubmit} className='pps-rec-exec-settings__form'>
        {item.barrierSelectionReason && (
          <div className='pps-rec-exec-settings__barrier-selection'>
            <strong>Auto-selected barrier:</strong> {item.selectedContract} {item.selectedBarrier}
            <br />
            <small>{item.barrierSelectionReason}</small>
          </div>
        )}

        <div className='pps-rec-exec-settings__section'>
          <h4>Entry Configuration</h4>
          <div className='pps-rec-exec-settings__grid'>
            <div className='pps-rec-exec-settings__field'>
              <label>Initial Stake (USD)</label>
              <input
                type='number'
                step='0.01'
                min='0.35'
                value={settings.stake}
                onChange={e => handleChange('stake', parseFloat(e.target.value) || 0)}
                className={errors.stake ? 'has-error' : ''}
              />
              {errors.stake && <span className='pps-rec-exec-settings__error'>{errors.stake}</span>}
            </div>
            <div className='pps-rec-exec-settings__field'>
              <label>Contract Duration (ticks)</label>
              <input
                type='number'
                step='1'
                min='1'
                value={settings.duration}
                onChange={e => handleChange('duration', parseInt(e.target.value) || 1)}
                className={errors.duration ? 'has-error' : ''}
              />
              {errors.duration && <span className='pps-rec-exec-settings__error'>{errors.duration}</span>}
            </div>
          </div>
        </div>

        <div className='pps-rec-exec-settings__section'>
          <h4>Run Limits</h4>
          <div className='pps-rec-exec-settings__grid'>
            <div className='pps-rec-exec-settings__field'>
              <label>Max Runs (suggested: {settings.maxRuns})</label>
              <input
                type='number'
                step='1'
                min='1'
                value={settings.maxRuns}
                onChange={e => handleChange('maxRuns', parseInt(e.target.value) || 1)}
                className={errors.maxRuns ? 'has-error' : ''}
              />
              {errors.maxRuns && <span className='pps-rec-exec-settings__error'>{errors.maxRuns}</span>}
            </div>
          </div>
        </div>

        {!isEvenOdd && !isMatchDiffers && (
          <div className='pps-rec-exec-settings__section'>
            <h4>Recovery Configuration (Over/Under only)</h4>
            <div className='pps-rec-exec-settings__grid'>
              <div className='pps-rec-exec-settings__field'>
                <label>Recovery Barrier (default: {item.selectedContract === 'DIGITOVER' ? 3 : 6})</label>
                <input
                  type='number'
                  step='1'
                  min='0'
                  max='9'
                  value={settings.recoveryBarrier}
                  onChange={e => handleChange('recoveryBarrier', parseInt(e.target.value) || 0)}
                  className={errors.recoveryBarrier ? 'has-error' : ''}
                />
                {errors.recoveryBarrier && <span className='pps-rec-exec-settings__error'>{errors.recoveryBarrier}</span>}
              </div>
              <div className='pps-rec-exec-settings__field'>
                <label>Max Recovery Attempts</label>
                <input
                  type='number'
                  step='1'
                  min='0'
                  value={settings.maxRecovery}
                  onChange={e => handleChange('maxRecovery', parseInt(e.target.value) || 0)}
                  className={errors.maxRecovery ? 'has-error' : ''}
                />
                {errors.maxRecovery && <span className='pps-rec-exec-settings__error'>{errors.maxRecovery}</span>}
              </div>
              <div className='pps-rec-exec-settings__field'>
                <label>Martingale Multiplier</label>
                <input
                  type='number'
                  step='0.1'
                  min='1'
                  value={settings.martingale}
                  onChange={e => handleChange('martingale', parseFloat(e.target.value) || 1)}
                  className={errors.martingale ? 'has-error' : ''}
                />
                {errors.martingale && <span className='pps-rec-exec-settings__error'>{errors.martingale}</span>}
              </div>
            </div>
          </div>
        )}

        {(isEvenOdd || isMatchDiffers) && (
          <div className='pps-rec-exec-settings__section pps-rec-exec-settings__section--info'>
            <p><strong>{isEvenOdd ? 'Even/Odd' : 'Matches/Differs'} signals:</strong> No barrier-based recovery available. The bot will execute single trades without martingale recovery.</p>
          </div>
        )}

        <div className='pps-rec-exec-settings__section'>
          <h4>Session Limits</h4>
          <div className='pps-rec-exec-settings__grid'>
            <div className='pps-rec-exec-settings__field'>
              <label>Take Profit (USD)</label>
              <input
                type='number'
                step='0.01'
                min='0'
                value={settings.takeProfit}
                onChange={e => handleChange('takeProfit', parseFloat(e.target.value) || 0)}
                className={errors.takeProfit ? 'has-error' : ''}
              />
              {errors.takeProfit && <span className='pps-rec-exec-settings__error'>{errors.takeProfit}</span>}
            </div>
            <div className='pps-rec-exec-settings__field'>
              <label>Stop Loss (USD)</label>
              <input
                type='number'
                step='0.01'
                min='0'
                value={settings.stopLoss}
                onChange={e => handleChange('stopLoss', parseFloat(e.target.value) || 0)}
                className={errors.stopLoss ? 'has-error' : ''}
              />
              {errors.stopLoss && <span className='pps-rec-exec-settings__error'>{errors.stopLoss}</span>}
            </div>
          </div>
        </div>

        <div className='pps-rec-exec-settings__actions'>
          <button type='button' className='pps-rec-exec-settings__btn pps-rec-exec-settings__btn--cancel' onClick={onCancel}>
            Cancel
          </button>
          <button type='submit' className='pps-rec-exec-settings__btn' disabled={hasErrors}>
            Run Recommendation
          </button>
        </div>
      </form>
    </div>
  );
};

/** Eligibility check for a recommendation item. */
function getRecommendationEligibility(item: Item, isDemoAccount: boolean): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (!item.candidate) {
    reasons.push('Accumulator execution is not yet implemented');
    return { eligible: false, reasons };
  }

  const c = item.candidate;

  // Check evidence quality
  if (c.aligned !== DEFAULT_ENGINE.windows.length) {
    reasons.push(`Weak evidence: only ${c.aligned}/${DEFAULT_ENGINE.windows.length} windows agree`);
  }

  // Check confidence
  if (c.confidence < DEFAULT_ENGINE.minConfidence) {
    reasons.push(`Low confidence: ${c.confidence}% (minimum ${DEFAULT_ENGINE.minConfidence}%)`);
  }

  // Check recent momentum
  if (c.recent < c.p) {
    reasons.push(`Recent momentum opposed: ${(c.recent * 100).toFixed(0)}% hit rate vs ${(c.p * 100).toFixed(0)}% expected`);
  }

  // Check contract compatibility
  if (c.family === 'overunder' && !item.selectedBarrier) {
    reasons.push('No eligible safer barrier found for execution');
  }

  // Matches/Differs need a specific digit
  if (c.family === 'matchesdiffers' && (c.barrier === null || c.barrier === undefined)) {
    reasons.push('Matches/Differs requires a specific digit');
  }

  // Over 1 entry bot needs entry digits configured
  if (c.family === 'overunder' && c.contract === 'DIGITOVER' && c.barrier === 1) {
    // Entry digits are hardcoded in XML (4,7,9) - this is handled in the bot
  }

  // Account restrictions
  if (!isDemoAccount) {
    reasons.push('Execution only available on demo accounts');
  }

  return {
    eligible: reasons.length === 0,
    reasons
  };
}

const Group = ({ title, note, items, onRunRecommendation, isDemoAccount, executions, onStop }: {
  title: string;
  note: string;
  items: Item[]; 
  onRunRecommendation: (item: Item, settings: TRunOptions, barrier: number, contract: string) => void;
  isDemoAccount: boolean;
  executions: Map<string, { status: string; error?: string; market?: string }>;
  onStop: (item: Item) => void;
}) => {
  const [showSettingsFor, setShowSettingsFor] = useState<number | null>(null);
  const [showEligibilityFor, setShowEligibilityFor] = useState<number | null>(null);
  const [loadingRunFor, setLoadingRunFor] = useState<number | null>(null);

  return (
    <div className='pps-sugg__card'>
      <h4 className='pps-sugg__title'>{title}</h4>
      <p className='pps-sugg__sub'>{note}</p>
      {items.length === 0 && <p className='pps-sugg__empty'>No market qualifies yet.</p>}
      {items.map((it, i) => {
        const eligibility = getRecommendationEligibility(it, isDemoAccount);
        const isLoading = loadingRunFor === i;
        const candidate = it.candidate as Candidate | null;
        const contract = it.selectedContract ?? candidate?.contract;
        const barrier = it.selectedBarrier ?? candidate?.barrier;
        const executionId = candidate && it.symbol && contract && barrier !== undefined && barrier !== null
          ? `${it.symbol}-${contract}-${barrier}`
          : null;
        const runState = executionId ? executions.get(executionId) : undefined;
        const isRunning = runState?.status === 'pending' || runState?.status === 'running';
        return (
          <div key={i} className={cx('pps-sugg__item', !eligibility.eligible && 'pps-sugg__item--ineligible')}>
            <div className='pps-sugg__head'>
              <b>{it.market}</b>
              <span className={cx('pps-sugg__badge', it.good && 'is-strong')}>{it.evidenceQuality === 'Strong' ? 'Strong' : 'Weak'}</span>
            </div>
            <div className='pps-sugg__what'>{it.title}</div>
            <div className='pps-sugg__why'>
              <div className='pps-sugg__metric-row'>
                <span className='pps-sugg__metric-label'>Window agreement:</span>
                <span className='pps-sugg__metric-value'>{it.windowAgreement}</span>
              </div>
              <div className='pps-sugg__metric-row'>
                <span className='pps-sugg__metric-label'>Historical bias:</span>
                <span className='pps-sugg__metric-value'>{it.historicalBias}</span>
              </div>
              <div className='pps-sugg__metric-row'>
                <span className='pps-sugg__metric-label'>Statistical evidence:</span>
                <span className='pps-sugg__metric-value'>{it.statisticalEvidence}</span>
              </div>
              <div className='pps-sugg__metric-row'>
                <span className='pps-sugg__metric-label'>Market regime:</span>
                <span className='pps-sugg__metric-value'>{it.marketRegime}</span>
              </div>
              <div className='pps-sugg__metric-row'>
                <span className='pps-sugg__metric-label'>Suggested contract:</span>
                <span className='pps-sugg__metric-value'>{it.suggestedContract}</span>
              </div>
              <div className='pps-sugg__metric-row'>
                <span className='pps-sugg__metric-label'>Evidence quality:</span>
                <span className='pps-sugg__metric-value'>{it.evidenceQuality}</span>
              </div>
              {it.barrierSelectionReason && (
                <div className='pps-sugg__metric-row pps-sugg__metric-row--barrier'>
                  <span className='pps-sugg__metric-label'>Auto-selected:</span>
                  <span className='pps-sugg__metric-value'>{it.selectedContract} {it.selectedBarrier}</span>
                </div>
              )}
            </div>

            {/* Eligibility toggle */}
            <button
              className={cx('pps-sugg__eligibility-toggle', !eligibility.eligible && 'ineligible')}
              onClick={() => setShowEligibilityFor(showEligibilityFor === i ? null : i)}
            >
              {showEligibilityFor === i ? 'Hide' : 'Show'} Eligibility
            </button>
            {showEligibilityFor === i && (
              <div className={cx('pps-sugg__eligibility', eligibility.eligible ? 'eligible' : 'ineligible')}>
                <p className='pps-sugg__eligibility-status'>
                  {eligibility.eligible ? '✓ Eligible for execution' : '✗ Not eligible for execution'}
                </p>
                {eligibility.reasons.length > 0 && (
                  <ul className='pps-sugg__eligibility-reasons'>
                    {eligibility.reasons.map((reason, ri) => (
                      <li key={ri}>{reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Execution settings modal or Run button */}
            {showSettingsFor === i ? (
              <RecommendationExecutionSettings
                item={it}
                market={it.market}
                onRun={(settings, barrier, contract) => {
                  setShowSettingsFor(null);
                  onRunRecommendation(it, settings, barrier, contract);
                }}
                onCancel={() => setShowSettingsFor(null)}
              />
            ) : (
              <div className='pps-sugg__actions'>
                <button
                  className={cx('pps-sugg__run-btn', !eligibility.eligible && 'disabled', isLoading && 'loading', isRunning && 'running')}
                  onClick={() => {
                    if (!eligibility.eligible) {
                      setShowEligibilityFor(i);
                      return;
                    }
                    setLoadingRunFor(i);
                    setTimeout(() => {
                      setShowSettingsFor(i);
                      setLoadingRunFor(null);
                    }, 150);
                  }}
                  disabled={!eligibility.eligible || isLoading || isRunning}
                >
                  {isLoading ? 'Preparing…' : isRunning ? 'Running…' : 'Run'}
                </button>
                {isRunning && (
                  <button className='pps-sugg__stop-btn' onClick={() => onStop(it)}>Stop</button>
                )}
                {runState && (
                  <span
                    className={cx('pps-sugg__status', `pps-sugg__status--${runState.status}`)}
                    data-testid={`execution-status-${executionId ?? i}`}
                  >
                    {runState.status === 'running' || runState.status === 'pending' ? 'Running…'
                      : runState.status === 'completed' ? 'Completed'
                      : runState.status === 'stopped' ? 'Stopped'
                      : `Error: ${runState.error ?? 'Execution failed'}`}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

/** Best markets for every strategy we use. Statistical skew only, not a prediction. */
export const MarketSuggestions = ({ isDemoAccount = false }: { isDemoAccount?: boolean }) => {
  const { data, status } = useSuggestions();
  const { runSignal, getExecution, stopExecution } = useSignalBotRunner();

  // Track which recommendation is being executed (same key the runner uses: raw symbol + contract + barrier).
  const [executions, setExecutions] = useState<Map<string, { status: string; error?: string; market?: string }>>(new Map());
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null);
  const activeSignalId = useRef<string | null>(null);

  // The runner drives a single Bot Builder session: at most one execution can be active at a time,
  // so another running execution blocks starting a new one and determines which card owns Stop.
  const runningEntries = useMemo(
    () => [...executions.entries()].filter(([, s]) => s.status === 'pending' || s.status === 'running'),
    [executions]
  );

  const handleRunRecommendation = useCallback(async (
    item: Item,
    settings: TRunOptions,
    barrier: number,
    contract: string
  ) => {
    if (!item.candidate) {
      setBlockedNotice('Accumulator execution is not yet implemented.');
      return;
    }

    const symbol = item.symbol ?? item.candidate.market;
    const signalId = `${symbol}-${contract}-${barrier}`;

    const existing = executions.get(signalId);
    if (existing && (existing.status === 'pending' || existing.status === 'running')) {
      setBlockedNotice(`${item.market}: an equivalent execution is already ${existing.status}.`);
      return;
    }

    const runningOther = runningEntries.find(([id]) => id !== signalId);
    if (runningOther) {
      const otherMarket = executions.get(runningOther[0])!.market ?? runningOther[0];
      setBlockedNotice(`${item.market}: ${otherMarket} is still running and is the active bot. Wait for it to finish before starting a new recommendation.`);
      return;
    }

    setBlockedNotice(null);
    activeSignalId.current = signalId;
    setExecutions(prev => {
      const next = new Map(prev);
      next.set(signalId, { status: 'pending', error: undefined, market: item.market });
      return next;
    });

    try {
      // Preload the exact recommendation (family, contract, barrier, raw symbol) into the bot.
      const signal = toExecutionSignal(item, contract, barrier, settings);
      await runSignal(signal, symbol, settings);

      // runSignal resolves after the bot finishes; mirror the runner's final state.
      const final = getExecution(signalId);
      const outcome = resolveExecutionOutcome(undefined, final);
      setExecutions(prev => {
        const next = new Map(prev);
        next.set(signalId, { ...(next.get(signalId) ?? {}), status: outcome.status, error: outcome.error, market: item.market });
        return next;
      });
    } catch (e: any) {
      const message = e?.message || 'Execution failed';
      const final = getExecution(signalId);
      const outcome = resolveExecutionOutcome(message, final);
      if (outcome.status === 'running' && message.includes('already pending or running')) {
        setBlockedNotice(`${item.market}: an equivalent execution is already running.`);
      }
      setExecutions(prev => {
        const next = new Map(prev);
        next.set(signalId, { ...(next.get(signalId) ?? {}), status: outcome.status, error: outcome.error, market: item.market });
        return next;
      });
    } finally {
      const final = getExecution(signalId);
      const terminal = !final || (final.status !== 'pending' && final.status !== 'running');
      if (activeSignalId.current === signalId && terminal) {
        activeSignalId.current = null;
      }
    }
  }, [executions, runSignal, getExecution, runningEntries]);

  const handleStopRecommendation = useCallback((item: Item) => {
    if (!item.candidate) return;
    const contract = item.selectedContract ?? item.candidate.contract;
    const barrier = item.selectedBarrier ?? item.candidate.barrier;
    const symbol = item.symbol ?? item.candidate.market;
    const signalId = `${symbol}-${contract}-${barrier}`;

    if (activeSignalId.current !== signalId) {
      const runningOther = runningEntries.find(([id]) => id !== signalId);
      if (runningOther) {
        const otherMarket = executions.get(runningOther[0])!.market ?? runningOther[0];
        setBlockedNotice(`Cannot stop ${item.market}: ${otherMarket} is still running and is the active bot. Stop that recommendation first.`);
      } else {
        setBlockedNotice(`No active execution for ${item.market}.`);
      }
      return;
    }

    stopExecution(signalId);
    const final = getExecution(signalId);
    setExecutions(prev => {
      const next = new Map(prev);
      next.set(signalId, { ...(next.get(signalId) ?? {}), status: final?.status ?? 'stopped', error: final?.error, market: item.market });
      return next;
    });
    if (activeSignalId.current === signalId) activeSignalId.current = null;
  }, [stopExecution, getExecution, executions, runningEntries]);

  return (
    <div className='pps-sugg'>
      {blockedNotice && <p className='pps-sugg__notice' role='status'>{blockedNotice}</p>}
      <p className='pps-sugg__note'>{status}. Strong means all {DEFAULT_ENGINE.windows.length} windows (50 to 1000 ticks) favour it with aligned evidence.</p>
      {!data && <p className='pps-sugg__empty'>Analysing Volatility, 1s Volatility and Jump markets...</p>}
      {data && (
        <div className='pps-sugg__grid'>
          <Group 
            title='Over / Under' 
            note='Safer Over 1-2 / Under 8-7 picks based on barrier 5 bias. Auto-selects best barrier.' 
            items={data.overunder} 
            onRunRecommendation={handleRunRecommendation}
            isDemoAccount={isDemoAccount}
            executions={executions}
            onStop={handleStopRecommendation}
          />
          <Group 
            title='Even / Odd' 
            note='Run count based on signal strength' 
            items={data.evenodd} 
            onRunRecommendation={handleRunRecommendation}
            isDemoAccount={isDemoAccount}
            executions={executions}
            onStop={handleStopRecommendation}
          />
          <Group 
            title='Matches / Differs' 
            note='Digit all windows favour or avoid' 
            items={data.matchesdiffers} 
            onRunRecommendation={handleRunRecommendation}
            isDemoAccount={isDemoAccount}
            executions={executions}
            onStop={handleStopRecommendation}
          />
          <Group 
            title='Over 1 entry bot' 
            note='Entry on last digit 4, 7 or 9' 
            items={data.over1} 
            onRunRecommendation={handleRunRecommendation}
            isDemoAccount={isDemoAccount}
            executions={executions}
            onStop={handleStopRecommendation}
          />
          <Group 
            title='Accumulators' 
            note='Calm markets, no recent spike (different execution path)' 
            items={data.accu} 
            onRunRecommendation={handleRunRecommendation}
            isDemoAccount={isDemoAccount}
            executions={executions}
            onStop={handleStopRecommendation}
          />
        </div>
      )}
    </div>
  );
};