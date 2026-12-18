import { useState, useEffect } from 'react';
import { TSignal } from '@/utils/signal-engine';
import './signal-card.scss';

type TExecutionSettings = {
    stake: number;
    maxRuns: number;
    maxRecovery: number;
    takeProfit: number;
    stopLoss: number;
    martingale: number;
    recoveryBarrier: number;
    duration: number;
};

type TExecutionSettingsProps = {
    signal: TSignal;
    market: string;
    onRun: (settings: TExecutionSettings) => void;
    onCancel: () => void;
    defaultSettings?: Partial<TExecutionSettings>;
};

const STRENGTH_MAX_RUNS: Record<TSignal['strength'], number> = {
    weak: 1,
    moderate: 2,
    strong: 3,
    very_strong: 5,
};

const isOverUnder = (signal: TSignal) =>
    signal.contract_type === 'DIGITOVER' || signal.contract_type === 'DIGITUNDER';

const getDefaultRecoveryBarrier = (signal: TSignal): number => {
    if (signal.contract_type === 'DIGITOVER') return 3;
    if (signal.contract_type === 'DIGITUNDER') return 6;
    return 5;
};

const ExecutionSettings = ({
    signal,
    market,
    onRun,
    onCancel,
    defaultSettings,
}: TExecutionSettingsProps) => {
    const [settings, setSettings] = useState<TExecutionSettings>({
        stake: defaultSettings?.stake ?? signal.recommended_stake ?? 0.5,
        maxRuns: defaultSettings?.maxRuns ?? STRENGTH_MAX_RUNS[signal.strength] ?? 1,
        maxRecovery: defaultSettings?.maxRecovery ?? 3,
        takeProfit: defaultSettings?.takeProfit ?? 5,
        stopLoss: defaultSettings?.stopLoss ?? 10,
        martingale: defaultSettings?.martingale ?? 2,
        recoveryBarrier: defaultSettings?.recoveryBarrier ?? getDefaultRecoveryBarrier(signal),
        duration: defaultSettings?.duration ?? 1,
    });

    const [errors, setErrors] = useState<Record<string, string>>({});

    useEffect(() => {
        const newErrors: Record<string, string> = {};
        if (settings.stake < 0.35) newErrors.stake = 'Minimum stake is 0.35';
        if (settings.maxRuns < 1) newErrors.maxRuns = 'Minimum 1 run';
        if (settings.maxRecovery < 0) newErrors.maxRecovery = 'Cannot be negative';
        if (settings.takeProfit < 0) newErrors.takeProfit = 'Cannot be negative';
        if (settings.stopLoss < 0) newErrors.stopLoss = 'Cannot be negative';
        if (settings.martingale < 1) newErrors.martingale = 'Minimum 1';
        if (isOverUnder(signal) && (settings.recoveryBarrier < 0 || settings.recoveryBarrier > 9)) {
            newErrors.recoveryBarrier = 'Barrier must be 0-9';
        }
        if (settings.duration < 1) newErrors.duration = 'Minimum 1 tick';
        setErrors(newErrors);
    }, [settings, signal.contract_type]);

    const hasErrors = Object.keys(errors).length > 0;

    const handleChange = (key: keyof TExecutionSettings, value: number) => {
        setSettings(prev => ({ ...prev, [key]: value }));
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (hasErrors) return;
        onRun(settings);
    };

    const isEvenOdd = signal.contract_type === 'DIGITEVEN' || signal.contract_type === 'DIGITODD';
    const directionLabel = isEvenOdd ? (signal.contract_type === 'DIGITEVEN' ? 'EVEN' : 'ODD')
        : signal.contract_type === 'DIGITOVER' ? `OVER ${signal.barrier}` : `UNDER ${signal.barrier}`;

    return (
        <div className='pps-execution-settings pps-signal-card--glass'>
            <div className='pps-execution-settings__header'>
                <h3>Execution Settings</h3>
                <span className='pps-execution-settings__signal-info'>
                    {market} · {directionLabel}
                </span>
            </div>

            <form onSubmit={handleSubmit} className='pps-execution-settings__form'>
                <div className='pps-execution-settings__section'>
                    <h4>Entry Configuration</h4>
                    <div className='pps-execution-settings__grid'>
                        <div className='pps-execution-settings__field'>
                            <label>Initial Stake (USD)</label>
                            <input
                                type='number'
                                step='0.01'
                                min='0.35'
                                value={settings.stake}
                                onChange={e => handleChange('stake', parseFloat(e.target.value) || 0)}
                                className={errors.stake ? 'has-error' : ''}
                            />
                            {errors.stake && <span className='pps-execution-settings__error'>{errors.stake}</span>}
                        </div>
                        <div className='pps-execution-settings__field'>
                            <label>Contract Duration (ticks)</label>
                            <input
                                type='number'
                                step='1'
                                min='1'
                                value={settings.duration}
                                onChange={e => handleChange('duration', parseInt(e.target.value) || 1)}
                                className={errors.duration ? 'has-error' : ''}
                            />
                            {errors.duration && <span className='pps-execution-settings__error'>{errors.duration}</span>}
                        </div>
                    </div>
                </div>

                <div className='pps-execution-settings__section'>
                    <h4>Run Limits</h4>
                    <div className='pps-execution-settings__grid'>
                        <div className='pps-execution-settings__field'>
                            <label>Max Runs (signal suggests {STRENGTH_MAX_RUNS[signal.strength]})</label>
                            <input
                                type='number'
                                step='1'
                                min='1'
                                value={settings.maxRuns}
                                onChange={e => handleChange('maxRuns', parseInt(e.target.value) || 1)}
                                className={errors.maxRuns ? 'has-error' : ''}
                            />
                            {errors.maxRuns && <span className='pps-execution-settings__error'>{errors.maxRuns}</span>}
                        </div>
                    </div>
                </div>

                {!isEvenOdd && (
                    <div className='pps-execution-settings__section'>
                        <h4>Recovery Configuration (Over/Under only)</h4>
                        <div className='pps-execution-settings__grid'>
                            <div className='pps-execution-settings__field'>
                                <label>Recovery Barrier (default: {getDefaultRecoveryBarrier(signal)})</label>
                                <input
                                    type='number'
                                    step='1'
                                    min='0'
                                    max='9'
                                    value={settings.recoveryBarrier}
                                    onChange={e => handleChange('recoveryBarrier', parseInt(e.target.value) || 0)}
                                    className={errors.recoveryBarrier ? 'has-error' : ''}
                                />
                                {errors.recoveryBarrier && <span className='pps-execution-settings__error'>{errors.recoveryBarrier}</span>}
                            </div>
                            <div className='pps-execution-settings__field'>
                                <label>Max Recovery Attempts</label>
                                <input
                                    type='number'
                                    step='1'
                                    min='0'
                                    value={settings.maxRecovery}
                                    onChange={e => handleChange('maxRecovery', parseInt(e.target.value) || 0)}
                                    className={errors.maxRecovery ? 'has-error' : ''}
                                />
                                {errors.maxRecovery && <span className='pps-execution-settings__error'>{errors.maxRecovery}</span>}
                            </div>
                            <div className='pps-execution-settings__field'>
                                <label>Martingale Multiplier</label>
                                <input
                                    type='number'
                                    step='0.1'
                                    min='1'
                                    value={settings.martingale}
                                    onChange={e => handleChange('martingale', parseFloat(e.target.value) || 1)}
                                    className={errors.martingale ? 'has-error' : ''}
                                />
                                {errors.martingale && <span className='pps-execution-settings__error'>{errors.martingale}</span>}
                            </div>
                        </div>
                    </div>
                )}

                {isEvenOdd && (
                    <div className='pps-execution-settings__section pps-execution-settings__section--info'>
                        <p><strong>Even/Odd signals:</strong> No barrier-based recovery available. The bot will execute single trades without martingale recovery.</p>
                    </div>
                )}

                <div className='pps-execution-settings__section'>
                    <h4>Session Limits</h4>
                    <div className='pps-execution-settings__grid'>
                        <div className='pps-execution-settings__field'>
                            <label>Take Profit (USD)</label>
                            <input
                                type='number'
                                step='0.01'
                                min='0'
                                value={settings.takeProfit}
                                onChange={e => handleChange('takeProfit', parseFloat(e.target.value) || 0)}
                                className={errors.takeProfit ? 'has-error' : ''}
                            />
                            {errors.takeProfit && <span className='pps-execution-settings__error'>{errors.takeProfit}</span>}
                        </div>
                        <div className='pps-execution-settings__field'>
                            <label>Stop Loss (USD)</label>
                            <input
                                type='number'
                                step='0.01'
                                min='0'
                                value={settings.stopLoss}
                                onChange={e => handleChange('stopLoss', parseFloat(e.target.value) || 0)}
                                className={errors.stopLoss ? 'has-error' : ''}
                            />
                            {errors.stopLoss && <span className='pps-execution-settings__error'>{errors.stopLoss}</span>}
                        </div>
                    </div>
                </div>

                <div className='pps-execution-settings__actions'>
                    <button type='button' className='pps-signal-card__run-btn pps-signal-card__run-btn--cancel' onClick={onCancel}>
                        Cancel
                    </button>
                    <button type='submit' className='pps-signal-card__run-btn' disabled={hasErrors}>
                        Run Signal
                    </button>
                </div>
            </form>
        </div>
    );
};

export default ExecutionSettings;
export type { TExecutionSettings };