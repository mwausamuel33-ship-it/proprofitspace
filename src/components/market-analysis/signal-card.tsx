import { useState } from 'react';
import { TSignal } from '@/utils/signal-engine';
import ExecutionSettings from './execution-settings';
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

type TSignalCardProps = {
    title: string;
    market: string;
    signal: TSignal;
    onSave?: (signal: TSignal) => void;
    onShare?: (signal: TSignal) => void;
    onFavorite?: (signal: TSignal) => void;
    onRun?: (signal: TSignal, settings: TExecutionSettings) => void;
    isExecuted?: boolean;
    executionStatus?: 'pending' | 'running' | 'completed' | 'stopped' | 'error';
    isRunningSignal?: boolean;
    isDemoAccount?: boolean;
};

const SIGNAL_AGE_LIMIT_MS = 5 * 60 * 1000;
const MIN_SAMPLE_SIZE = 20;
const MIN_STRENGTH_FOR_EXECUTION: TSignal['strength'] = 'strong';

const isSignalExpired = (signal: TSignal): boolean => Date.now() - signal.timestamp > SIGNAL_AGE_LIMIT_MS;

const getExecutionEligibility = (signal: TSignal, isDemoAccount: boolean): { eligible: boolean; reasons: string[] } => {
    const reasons: string[] = [];
    
    if (isSignalExpired(signal)) {
        reasons.push('Signal expired (older than 5 minutes)');
    }
    if (signal.sample_size == null || !Number.isFinite(signal.sample_size) || signal.sample_size < MIN_SAMPLE_SIZE) {
        reasons.push(`Insufficient sample size (${signal.sample_size ?? 'none'} < ${MIN_SAMPLE_SIZE})`);
    }
    if (signal.strength === 'weak' || signal.strength === 'moderate') {
        reasons.push(`Signal strength "${signal.strength}" below execution threshold (requires "strong" or "very_strong")`);
    }
    if (signal.contract_type === 'DIGITEVEN' || signal.contract_type === 'DIGITODD') {
        reasons.push('Even/Odd signals execute without barrier-based recovery');
    }
    if (signal.barrier === null && (signal.contract_type === 'DIGITOVER' || signal.contract_type === 'DIGITUNDER')) {
        reasons.push('No barrier defined for this signal');
    }
    if (isDemoAccount) {
        reasons.push('Demo account restriction: execution disabled');
    }
    
    return {
        eligible: reasons.length === 0,
        reasons
    };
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

const RISK_COLOR: Record<string, string> = {
    low: 'var(--brand-success)',
    medium: 'var(--brand-warning)',
    high: 'var(--status-danger)',
    extreme: 'var(--status-danger)',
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
    isDemoAccount = false,
}: TSignalCardProps) => {
    const [showExplanation, setShowExplanation] = useState(false);
    const [showEligibility, setShowEligibility] = useState(false);
    const [isFavorited, setIsFavorited] = useState(false);
    const [showSettings, setShowSettings] = useState(false);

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
    const eligibility = getExecutionEligibility(signal, isDemoAccount);
    const expired = isSignalExpired(signal);
    const age = formatAge(timestamp);

    const handleFavorite = () => {
        setIsFavorited(previous => !previous);
        onFavorite?.(signal);
    };

    const handleRun = () => {
        if (!eligibility.eligible || isExecuted || !onRun) return;
        setShowSettings(true);
    };

    const handleSettingsRun = (settings: TExecutionSettings) => {
        setShowSettings(false);
        onRun?.(signal, settings);
    };

    const handleSettingsCancel = () => {
        setShowSettings(false);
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
                    {(isOverUnder || contract_type === 'DIGITEVEN' || contract_type === 'DIGITODD') && (
                        <div className='pps-signal-card__direction-group'>
                            {isOverUnder && direction && (
                                <>
                                    <span className='pps-signal-card__direction-badge' style={{ color: direction.color, background: direction.bg }}>
                                        {direction.label}
                                    </span>
                                    <span className='pps-signal-card__barrier'>{barrier !== null ? barrier : '—'}</span>
                                </>
                            )}
                            {!isOverUnder && (
                                <span className='pps-signal-card__direction-badge pps-signal-card__direction-badge--evenodd' style={{ 
                                    color: contract_type === 'DIGITEVEN' ? 'var(--brand-primary)' : 'var(--brand-secondary)',
                                    background: contract_type === 'DIGITEVEN' ? 'rgba(0, 212, 255, 0.10)' : 'rgba(124, 58, 237, 0.10)'
                                }}>
                                    {contract_type === 'DIGITEVEN' ? 'EVEN' : 'ODD'}
                                </span>
                            )}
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
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Risk</span>
                    <span className='pps-signal-card__metric-value' style={{ color: RISK_COLOR[risk_level] }}>
                        {risk_level.charAt(0).toUpperCase() + risk_level.slice(1)}
                    </span>
                </div>
            </div>

            <div className='pps-signal-card__recovery'>
                <span className='pps-signal-card__recovery-label'>Recovery:</span>
                <span className='pps-signal-card__recovery-config'>
                    {contract_type === 'DIGITOVER' ? 'OVER 3' : contract_type === 'DIGITUNDER' ? 'UNDER 6' : 'Not applicable (Even/Odd)'}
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

            <button
                className='pps-signal-card__explanation-toggle'
                onClick={() => setShowEligibility(previous => !previous)}
            >
                <span>{showEligibility ? 'Hide' : 'Show'} Execution Eligibility</span>
                <span className='pps-signal-card__explanation-arrow'>{showEligibility ? '&#9650;' : '&#9660;'}</span>
            </button>

            {showEligibility && (
                <div className='pps-signal-card__explanation pps-signal-card__eligibility'>
                    <p className={`pps-signal-card__eligibility-status ${eligibility.eligible ? 'eligible' : 'ineligible'}`}>
                        {eligibility.eligible ? '✓ Eligible for execution' : '✗ Not eligible for execution'}
                    </p>
                    {eligibility.reasons.length > 0 && (
                        <ul className='pps-signal-card__eligibility-reasons'>
                            {eligibility.reasons.map((reason, i) => (
                                <li key={i}>{reason}</li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            <div className='pps-signal-card__run-group'>
                {showSettings && !isExecuted && (
                    <ExecutionSettings
                        signal={signal}
                        market={market}
                        onRun={handleSettingsRun}
                        onCancel={handleSettingsCancel}
                    />
                )}
                {!showSettings && (
                    <button
                        className={`pps-signal-card__run-btn${isExecuted ? ' pps-signal-card__run-btn--done' : ''}${!eligibility.eligible ? ' pps-signal-card__run-btn--disabled' : ''}${isRunningSignal ? ' pps-signal-card__run-btn--running' : ''}`}
                        onClick={handleRun}
                        disabled={!eligibility.eligible || isExecuted || isRunningSignal}
                    >
                        {isRunningSignal ? '&#9724;' : runLabel}
                    </button>
                )}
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
export type { TExecutionSettings };