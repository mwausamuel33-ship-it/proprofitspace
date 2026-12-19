import { useCallback, useEffect, useMemo, useState } from 'react';
import { setAnalysedMarket } from '@/utils/analysed-market';
import { observer } from 'mobx-react-lite';
import classNames from 'classnames';
import { SignalCard, TExecutionSettings } from '@/components/market-analysis';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { useTickHistory } from '@/hooks/useTickHistory';
import { useSignalBotRunner } from '@/hooks/use-signal-bot-runner';
import {
    computeDigitDistribution,
    computeEvenOdd,
    getDecimalPlaces,
    getLastDigit,
    getSyntheticMarkets,
} from '@/utils/digit-stats';
import { computeDigitStats, computeEvenOddSignal, computeOverUnderSignal } from '@/utils/signal-engine';
import { Localize } from '@deriv-com/translations';
import { DigitCircles, MarketSuggestions, isAnalysisMarket, marketOrder } from '@/pages/signal-center/analysis-widgets';
import { AnalysisEnginePanels, toDigitStats } from './engine/engine-panels';
import { useAnalysisEngine } from './engine/use-analysis-engine';
import { derivTransport } from './engine/deriv-transport';
import './analysis-tool.scss';

const MAX_FETCH = 5000;
const MIN_WINDOW = 10;
const MAX_WINDOW = 5000;

const AnalysisTool = observer(() => {
    const { connectionStatus } = useApiBase();
    const { client } = useStore() ?? {};
    const { runSignal, stopExecution, getExecution, isExecuted, isExecuting } = useSignalBotRunner();
    const [markets, setMarkets] = useState<{ symbol: string; display_name: string }[]>([]);
    const [symbol, setSymbol] = useState('');
    const [viewMode, setViewMode] = useState<'signals' | 'engine'>('signals');
    useEffect(() => {
        if (symbol) setAnalysedMarket(symbol);
    }, [symbol]);
    const [ticks_window_input, setTicksWindowInput] = useState('1000');
    const [ticks_window, setTicksWindow] = useState(1000);
    const [barrier, setBarrier] = useState(5);

    useEffect(() => {
        if (connectionStatus === CONNECTION_STATUS.OPENED) {
            const list = getSyntheticMarkets()
                .filter(m => isAnalysisMarket(m.symbol))
                .sort((a, b) => marketOrder(a.symbol) - marketOrder(b.symbol));
            if (list.length) {
                setMarkets(list);
                setSymbol(prev => prev || list[0].symbol);
            }
        }
    }, [connectionStatus]);

    const { prices, current_price, is_loading, error } = useTickHistory(symbol, MAX_FETCH);

    const decimals = useMemo(() => getDecimalPlaces(symbol), [symbol, markets]);

    const windowed_prices = useMemo(() => prices.slice(-ticks_window), [prices, ticks_window]);
    const digits = useMemo(
        () => windowed_prices.map(p => getLastDigit(p, decimals)),
        [windowed_prices, decimals]
    );
    const stats = useMemo(() => computeDigitStats(digits), [digits]);
    const current_digit = digits.length ? digits[digits.length - 1] : null;
    const even_odd = useMemo(() => computeEvenOdd(digits), [digits]);
    const even_count = useMemo(() => digits.filter(d => d % 2 === 0).length, [digits]);
    const _odd_count = useMemo(() => digits.length - even_count, [digits, even_count]);

    const even_odd_signal = useMemo(() => computeEvenOddSignal(digits, windowed_prices), [digits, windowed_prices]);
    const over_under_signal = useMemo(() => computeOverUnderSignal(digits, barrier, windowed_prices), [digits, barrier, windowed_prices]);

    const overSignalId = useMemo(() => String(over_under_signal.timestamp), [over_under_signal]);
    const evenSignalId = useMemo(() => String(even_odd_signal.timestamp), [even_odd_signal]);
    
    const overExecution = useMemo(() => getExecution(overSignalId), [getExecution, overSignalId]);
    const evenExecution = useMemo(() => getExecution(evenSignalId), [getExecution, evenSignalId]);
    
    const isOverExecuted = useMemo(() => isExecuted(overSignalId), [isExecuted, overSignalId]);
    const isEvenExecuted = useMemo(() => isExecuted(evenSignalId), [isExecuted, evenSignalId]);
    
    const isOverRunning = useMemo(() => isExecuting && overExecution?.status === 'running', [isExecuting, overExecution]);
    const isEvenRunning = useMemo(() => isExecuting && evenExecution?.status === 'running', [isExecuting, evenExecution]);

    const isDemoAccount = useMemo(() => client?.is_virtual === true, [client]);

    const engineState = useAnalysisEngine({
        transport: derivTransport,
        symbol,
        primaryWindow: ticks_window,
        barrier,
        throttleMs: 1500,
    });

    const handleRunSignal = useCallback(
        async (signal: any, settings: TExecutionSettings) => {
            try {
                await runSignal(signal, symbol, settings);
            } catch (e: any) {
                console.error('Signal execution failed:', e?.message || e);
            }
        },
        [runSignal, symbol]
    );

    const handleStopOverSignal = useCallback(() => {
        stopExecution(overSignalId);
    }, [stopExecution, overSignalId]);

    const handleStopEvenSignal = useCallback(() => {
        stopExecution(evenSignalId);
    }, [stopExecution, evenSignalId]);

    const commitTicksWindow = () => {
        const parsed = Number(ticks_window_input);
        const clamped = Number.isFinite(parsed) ? Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, Math.round(parsed))) : ticks_window;
        setTicksWindow(clamped);
        setTicksWindowInput(String(clamped));
    };

    const renderExecutionMonitor = (execution: any, signalId: string, onStop: () => void, label: string) => {
        if (!execution) return null;

        const status = execution.status;
        const settings = execution.settings;
        const currentRun = execution.currentRun ?? 0;
        const totalRuns = execution.totalRuns ?? 0;
        const wins = execution.wins ?? 0;
        const losses = execution.losses ?? 0;
        const profitLoss = execution.profitLoss ?? 0;
        const recoveryAttempts = execution.recoveryAttempts ?? 0;

        const isRunning = status === 'running';
        const isFinished = ['completed', 'stopped', 'error'].includes(status);

        return (
            <div className='pps-analysis-tool__execution-monitor' key={signalId}>
                <div className='pps-analysis-tool__execution-header'>
                    <span className={`pps-analysis-tool__execution-badge pps-analysis-tool__execution-badge--${status}`}>
                        {status.charAt(0).toUpperCase() + status.slice(1)}
                    </span>
                    <span className='pps-analysis-tool__execution-label'>{label}</span>
                </div>

                {isRunning && (
                    <div className='pps-analysis-tool__execution-running'>
                        <span className='pps-analysis-tool__execution-dot'></span>
                        <span>Executing signal&hellip;</span>
                        <button
                            className='pps-analysis-tool__execution-stop'
                            onClick={onStop}
                        >
                            Stop
                        </button>
                    </div>
                )}

                <div className='pps-analysis-tool__execution-stats'>
                    <div className='pps-analysis-tool__stat'>
                        <span className='pps-analysis-tool__stat-label'>Run</span>
                        <span className='pps-analysis-tool__stat-value'>{currentRun} / {totalRuns}</span>
                    </div>
                    <div className='pps-analysis-tool__stat'>
                        <span className='pps-analysis-tool__stat-label'>Wins</span>
                        <span className='pps-analysis-tool__stat-value pps-analysis-tool__stat-value--win'>{wins}</span>
                    </div>
                    <div className='pps-analysis-tool__stat'>
                        <span className='pps-analysis-tool__stat-label'>Losses</span>
                        <span className='pps-analysis-tool__stat-value pps-analysis-tool__stat-value--loss'>{losses}</span>
                    </div>
                    <div className='pps-analysis-tool__stat'>
                        <span className='pps-analysis-tool__stat-label'>P/L</span>
                        <span className={`pps-analysis-tool__stat-value ${profitLoss >= 0 ? 'pps-analysis-tool__stat-value--positive' : 'pps-analysis-tool__stat-value--negative'}`}>
                            {profitLoss >= 0 ? '+' : ''}{profitLoss.toFixed(2)}
                        </span>
                    </div>
                    {recoveryAttempts > 0 && (
                        <div className='pps-analysis-tool__stat'>
                            <span className='pps-analysis-tool__stat-label'>Recovery</span>
                            <span className='pps-analysis-tool__stat-value'>{recoveryAttempts}</span>
                        </div>
                    )}
                </div>

                {settings && (
                    <div className='pps-analysis-tool__execution-settings-summary'>
                        <span>Stake: {settings.stake}</span>
                        <span>Max Runs: {settings.maxRuns}</span>
                        <span>Martingale: {settings.martingale}x</span>
                        {settings.recoveryBarrier && <span>Recovery Barrier: {settings.recoveryBarrier}</span>}
                        <span>TP: {settings.takeProfit} / SL: {settings.stopLoss}</span>
                    </div>
                )}

                {isFinished && execution.error && (
                    <div className='pps-analysis-tool__execution-error'>{execution.error}</div>
                )}
            </div>
        );
    };

    return (
        <div className='pps-analysis-tool'>
            <div className='pps-analysis-tool__header'>
                <h2 className='pps-analysis-tool__title'>
                    <Localize i18n_default_text='AI Signal Center' />
                </h2>
                <p className='pps-analysis-tool__subtitle'>
                    <Localize i18n_default_text='Advanced market analysis with AI-powered signals' />
                </p>
            </div>

            <div className='pps-analysis-tool__controls'>
                <div className='pps-analysis-tool__control'>
                    <label className='pps-analysis-tool__label'>
                        <Localize i18n_default_text='Market' />
                    </label>
                    <select
                        className='pps-analysis-tool__select'
                        value={symbol}
                        onChange={e => setSymbol(e.target.value)}
                    >
                        {markets.map(m => (
                            <option key={m.symbol} value={m.symbol}>{m.display_name || m.symbol}</option>
                        ))}
                    </select>
                </div>
                <div className='pps-analysis-tool__control'>
                    <label className='pps-analysis-tool__label'>
                        <Localize i18n_default_text='Ticks Window' />
                    </label>
                    <input
                        className='pps-analysis-tool__input'
                        type='number'
                        min={MIN_WINDOW}
                        max={MAX_WINDOW}
                        value={ticks_window_input}
                        onChange={e => setTicksWindowInput(e.target.value)}
                        onBlur={commitTicksWindow}
                        onKeyDown={e => e.key === 'Enter' && commitTicksWindow()}
                    />
                </div>
                <div className='pps-analysis-tool__control'>
                    <label className='pps-analysis-tool__label'>
                        <Localize i18n_default_text='Over/Under Barrier' />
                    </label>
                    <select
                        className='pps-analysis-tool__select'
                        value={barrier}
                        onChange={e => setBarrier(Number(e.target.value))}
                    >
                        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => (
                            <option key={d} value={d}>{d}</option>
                        ))}
                    </select>
                </div>
                <div className='pps-analysis-tool__control'>
                    <label className='pps-analysis-tool__label'>
                        <Localize i18n_default_text='View' />
                    </label>
                    <select
                        className='pps-analysis-tool__select'
                        value={viewMode}
                        onChange={e => setViewMode(e.target.value as 'signals' | 'engine')}
                    >
                        <option value='signals'><Localize i18n_default_text='Signal Cards' /></option>
                        <option value='engine'><Localize i18n_default_text='Analysis Engine' /></option>
                    </select>
                </div>
            </div>

            <div className='pps-analysis-tool__price-bar'>
                <span className='pps-analysis-tool__price'>
                    {current_price !== null ? current_price.toFixed(decimals) : '—'}
                </span>
                <span className='pps-analysis-tool__current-digit'>{current_digit ?? '—'}</span>
            </div>

            {error && <div className='pps-analysis-tool__error'>{error}</div>}

            {is_loading && (
                <div className='pps-analysis-tool__loading'>
                    <div className='skeleton' style={{ height: '2rem', width: '200px' }} />
                </div>
            )}

            {viewMode === 'signals' && (
                <>
                    <div className='pps-analysis-tool__section'>
                        <div className='pps-analysis-tool__section-header'>
                            <span>
                                <Localize i18n_default_text='Last {{count}} ticks digit distribution' values={{ count: ticks_window }} />
                            </span>
                            <span className='pps-analysis-tool__progress'>
                                {Math.min(windowed_prices.length, ticks_window)}/{ticks_window}
                            </span>
                        </div>
                        <DigitCircles
                            stats={stats}
                            current={current_digit}
                            window={ticks_window}
                            onWindow={w => {
                                setTicksWindow(w);
                                setTicksWindowInput(String(w));
                            }}
                        />
                    </div>

                    <div className='pps-analysis-tool__section'>
                        <div className='pps-analysis-tool__section-header'>
                            <span><Localize i18n_default_text='Even/Odd Balance' /></span>
                        </div>
                        <div className='pps-even-odd-bar'>
                            <div className='pps-even-odd-bar__fill pps-even-odd-bar__fill--even' style={{ width: `${even_odd.even_percentage || 1}%` }}>
                                <span>Even {even_odd.even_percentage.toFixed(1)}%</span>
                            </div>
                            <div className='pps-even-odd-bar__fill pps-even-odd-bar__fill--odd' style={{ width: `${even_odd.odd_percentage || 1}%` }}>
                                <span>Odd {even_odd.odd_percentage.toFixed(1)}%</span>
                            </div>
                        </div>
                    </div>

                    <div className='pps-analysis-tool__section'>
                        <div className='pps-analysis-tool__section-header'>
                            <span><Localize i18n_default_text='Market suggestions by strategy' /></span>
                        </div>
                        <MarketSuggestions isDemoAccount={isDemoAccount} />
                    </div>

                    <div className='pps-analysis-tool__section'>
                        <div className='pps-analysis-tool__section-header'>
                            <span><Localize i18n_default_text='AI Signal Center' /></span>
                        </div>
                        <p className='pps-analysis-tool__disclaimer'>
                            <Localize i18n_default_text='These cards compare historical digit frequencies with theoretical baselines. Statistical scores are approximate descriptive evidence, not probabilities of winning or predictions of the next tick.' />
                        </p>
                        <div className='pps-analysis-tool__signal-grid'>
                            <SignalCard
                                title='Even/Odd'
                                market={symbol}
                                signal={even_odd_signal}
                                onRun={handleRunSignal}
                                isExecuted={isEvenExecuted}
                                executionStatus={evenExecution?.status}
                                isRunningSignal={isEvenRunning}
                                isDemoAccount={isDemoAccount}
                            />
                            <SignalCard
                                title={`Over/Under (barrier ${barrier})`}
                                market={symbol}
                                signal={over_under_signal}
                                onRun={handleRunSignal}
                                isExecuted={isOverExecuted}
                                executionStatus={overExecution?.status}
                                isRunningSignal={isOverRunning}
                                isDemoAccount={isDemoAccount}
                            />
                        </div>

                        {(isOverExecuted || isOverRunning || isEvenExecuted || isEvenRunning) && (
                            <div className='pps-analysis-tool__execution-monitors'>
                                {renderExecutionMonitor(overExecution, overSignalId, handleStopOverSignal, 'Over/Under')}
                                {renderExecutionMonitor(evenExecution, evenSignalId, handleStopEvenSignal, 'Even/Odd')}
                            </div>
                        )}
                    </div>
                </>
            )}

            {viewMode === 'engine' && (
                <AnalysisEnginePanels
                    state={engineState}
                    primaryWindow={ticks_window}
                    barrier={barrier}
                />
            )}
        </div>
    );
});

export default AnalysisTool;