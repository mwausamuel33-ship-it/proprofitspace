import { useState } from 'react';
import { TSignal } from '@/utils/signal-engine';
import './signal-card.scss';

type TSignalCardProps = {
    title: string;
    market: string;
    signal: TSignal;
    onSave?: (signal: TSignal) => void;
    onShare?: (signal: TSignal) => void;
    onFavorite?: (signal: TSignal) => void;
    onRun?: (signal: TSignal) => void;
    isExecuted?: boolean;
    executionStatus?: 'pending' | 'running' | 'completed' | 'stopped' | 'error';
    isRunningSignal?: boolean;
};

const SIGNAL_AGE_LIMIT_MS = 5 * 60 * 1000;

const isSignalExpired = (signal: TSignal): boolean => Date.now() - signal.timestamp > SIGNAL_AGE_LIMIT_MS;

const isSignalExecutable = (signal: TSignal): boolean => {
    return (
        !isSignalExpired(signal) &&
        signal.sample_size >= 20 &&
        (signal.strength === 'strong' || signal.strength === 'very_strong') &&
        (signal.contract_type === 'DIGITOVER' || signal.contract_type === 'DIGITUNDER') &&
        signal.barrier !== null
    );
};

const formatAge = (timestamp: number): string => {
    const ageSec = Math.floor((Date.now() - timestamp) / 1000);
    if (ageSec < 60) return `${ageSec}s ago`;
    const ageMin = Math.floor(ageSec / 60);
    return `${ageMin}m ago`;
};

const STRENGTH_COLOR: Record<string, string> = {
    weak: 'var(--text-less-prominent)',
    moderate: 'var(--brand-warning)',
    strong: 'var(--brand-success)',
    very_strong: 'var(--brand-primary)',
};

const DIRECTION_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
    DIGITOVER: { label: 'OVER', color: 'var(--brand-success)', bg: 'rgba(0, 212, 255, 0.10)' },
    DIGITUNDER: { label: 'UNDER', color: 'var(--brand-danger)', bg: 'rgba(255, 51, 102, 0.10)' },
};

const SignalCard = ({
    title,
    market,
    signal,
    onSave,
    onShare,
    onFavorite,
    onRun,
    isExecuted = false,
    executionStatus,
    isRunningSignal = false,
}: TSignalCardProps) => {
    const [showExplanation, setShowExplanation] = useState(false);
    const [isFavorited, setIsFavorited] = useState(false);

    const {
        label,
        contract_type,
        observed_percentage,
        expected_percentage,
        deviation,
        z_score,
        sample_size,
        reason,
        ai_explanation,
        confidence,
        strength,
        risk_level,
        recommended_stake,
        recommended_max_runs,
        barrier,
        timestamp,
    } = signal;

    const direction = DIRECTION_CONFIG[contract_type];
    const isOverUnder = contract_type === 'DIGITOVER' || contract_type === 'DIGITUNDER';
    const executable = isSignalExecutable(signal);
    const expired = isSignalExpired(signal);
    const age = formatAge(timestamp);

    const handleFavorite = () => {
        setIsFavorited(previous => !previous);
        onFavorite?.(signal);
    };

    const handleRun = () => {
        if (!executable || isExecuted || !onRun) return;
        onRun(signal);
    };

    const runLabel = isExecuted
        ? executionStatus === 'running'
            ? 'RUNNING'
            : executionStatus === 'completed'
                ? 'COMPLETED'
                : executionStatus === 'stopped'
                    ? 'STOPPED'
                    : 'ERROR'
        : 'RUN';

    return (
        <div
            className={`pps-signal-card pps-signal-card--glass ${isOverUnder ? 'pps-signal-card--over-under' : ''}${
                isExecuted ? ' pps-signal-card--executed' : ''
            }${isRunningSignal ? ' pps-signal-card--running' : ''}`}
        >
            <div className='pps-signal-card__header'>
                <div className='pps-signal-card__title-group'>
                    <span className='pps-signal-card__market'>{market}</span>
                    {isOverUnder && direction && (
                        <div className='pps-signal-card__direction-group'>
                            <span className='pps-signal-card__direction-badge' style={{ color: direction.color, background: direction.bg }}>
                                {direction.label}
                            </span>
                            <span className='pps-signal-card__barrier'>{barrier !== null ? barrier : '—'}</span>
                        </div>
                    )}
                    <h3 className='pps-signal-card__title'>{title}</h3>
                </div>
                <div className='pps-signal-card__header-actions'>
                    <button className='pps-signal-card__icon-btn' onClick={handleFavorite} title='Favorite'>
                        {isFavorited ? '&#9733;' : '&#9734;'}
                    </button>
                    <button className='pps-signal-card__icon-btn' onClick={() => onShare?.(signal)} title='Share'>
                        &#8599;
                    </button>
                    <button className='pps-signal-card__icon-btn' onClick={() => onSave?.(signal)} title='Save'>
                        &#128198;
                    </button>
                </div>
            </div>

            <div className='pps-signal-card__main'>
                <div className='pps-signal-card__pick'>
                    <span className='pps-signal-card__pick-label'>{label}</span>
                    <span className='pps-signal-card__pick-type'>{contract_type}</span>
                </div>
                <div className='pps-signal-card__freshness'>
                    <span className={`pps-signal-card__freshness-badge ${expired ? 'pps-signal-card__freshness-badge--expired' : ''}`}>
                        {expired ? 'Expired' : `Fresh · ${age}`}
                    </span>
                    <span className='pps-signal-card__strength' style={{ color: STRENGTH_COLOR[strength] }}>
                        {strength.charAt(0).toUpperCase() + strength.slice(1)}
                    </span>
                </div>
            </div>

            <div className='pps-signal-card__metrics'>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Observed</span>
                    <span className='pps-signal-card__metric-value'>{observed_percentage.toFixed(1)}%</span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Baseline</span>
                    <span className='pps-signal-card__metric-value'>{expected_percentage.toFixed(1)}%</span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Deviation</span>
                    <span className={`pps-signal-card__metric-value ${deviation > 0 ? 'pps-signal-card__metric-value--up' : deviation < 0 ? 'pps-signal-card__metric-value--down' : ''}`}>
                        {deviation > 0 ? '+' : ''}{deviation.toFixed(1)} pp
                    </span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Z-score</span>
                    <span className='pps-signal-card__metric-value'>{z_score.toFixed(2)}</span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Sample</span>
                    <span className='pps-signal-card__metric-value'>{sample_size}</span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Planned runs</span>
                    <span className='pps-signal-card__metric-value'>{recommended_max_runs}</span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Stake</span>
                    <span className='pps-signal-card__metric-value'>{recommended_stake.toFixed(2)}</span>
                </div>
            </div>

            <div className='pps-signal-card__recovery'>
                <span className='pps-signal-card__recovery-label'>Recovery:</span>
                <span className='pps-signal-card__recovery-config'>
                    {contract_type === 'DIGITOVER' ? 'OVER 3' : contract_type === 'DIGITUNDER' ? 'UNDER 6' : '—'}
                    <span className='pps-signal-card__recovery-divider'>&#8226;</span>
                    Max {Math.max(recommended_max_runs, 1)} attempts
                </span>
            </div>

            <p className='pps-signal-card__disclaimer'>
                Historical frequency comparison only. Not a probability of winning or a prediction of the next tick.
            </p>

            <button
                className='pps-signal-card__explanation-toggle'
                onClick={() => setShowExplanation(previous => !previous)}
            >
                <span>{showExplanation ? 'Hide' : 'Show'} Statistical Notes</span>
                <span className='pps-signal-card__explanation-arrow'>{showExplanation ? '&#9650;' : '&#9660;'}</span>
            </button>

            {showExplanation && (
                <div className='pps-signal-card__explanation'>
                    <p className='pps-signal-card__reason'>{reason}</p>
                    <div className='pps-signal-card__ai-box'>
                        <strong>Additional diagnostics:</strong>
                        <p>{ai_explanation}</p>
                    </div>
                </div>
            )}

            <div className='pps-signal-card__run-group'>
                <button
                    className={`pps-signal-card__run-btn${isExecuted ? ' pps-signal-card__run-btn--done' : ''}${!executable ? ' pps-signal-card__run-btn--disabled' : ''}${isRunningSignal ? ' pps-signal-card__run-btn--running' : ''}`}
                    onClick={handleRun}
                    disabled={!executable || isExecuted || isRunningSignal}
                >
                    {isRunningSignal ? '&#9724;' : runLabel}
                </button>
                {isExecuted && executionStatus && (
                    <span className={`pps-signal-card__run-status pps-signal-card__run-status--${executionStatus}`}>
                        {executionStatus.charAt(0).toUpperCase() + executionStatus.slice(1)}
                    </span>
                )}
            </div>
        </div>
    );
};

export default SignalCard;
