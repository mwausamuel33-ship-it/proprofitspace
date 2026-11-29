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
};

const SignalCard = ({ title, market, signal, onSave, onShare, onFavorite }: TSignalCardProps) => {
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
    } = signal;

    const handleFavorite = () => {
        setIsFavorited(previous => !previous);
        onFavorite?.(signal);
    };

    return (
        <div className='pps-signal-card pps-signal-card--glass'>
            <div className='pps-signal-card__header'>
                <div className='pps-signal-card__title-group'>
                    <span className='pps-signal-card__market'>{market}</span>
                    <h3 className='pps-signal-card__title'>{title}</h3>
                </div>
                <div className='pps-signal-card__header-actions'>
                    <button className='pps-signal-card__icon-btn' onClick={handleFavorite} title='Favorite'>
                        {isFavorited ? '⭐' : '☆'}
                    </button>
                    <button className='pps-signal-card__icon-btn' onClick={() => onShare?.(signal)} title='Share'>
                        ↗
                    </button>
                    <button className='pps-signal-card__icon-btn' onClick={() => onSave?.(signal)} title='Save'>
                        💾
                    </button>
                </div>
            </div>

            <div className='pps-signal-card__main'>
                <div className='pps-signal-card__pick'>
                    <span className='pps-signal-card__pick-label'>{label}</span>
                    <span className='pps-signal-card__pick-type'>{contract_type}</span>
                </div>
            </div>

            <div className='pps-signal-card__metrics'>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Observed frequency</span>
                    <span className='pps-signal-card__metric-value'>{observed_percentage.toFixed(1)}%</span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Theoretical baseline</span>
                    <span className='pps-signal-card__metric-value'>{expected_percentage.toFixed(1)}%</span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Deviation</span>
                    <span className='pps-signal-card__metric-value'>
                        {deviation > 0 ? '+' : ''}{deviation.toFixed(1)} pp
                    </span>
                </div>
                <div className='pps-signal-card__metric'>
                    <span className='pps-signal-card__metric-label'>Z-score</span>
                    <span className='pps-signal-card__metric-value'>{z_score.toFixed(2)}</span>
                </div>
            </div>

            <div className='pps-signal-card__health'>
                <span className='pps-signal-card__health-label'>
                    Historical sample: {sample_size} valid ticks
                </span>
            </div>

            <p className='pps-signal-card__disclaimer'>
                Historical frequency comparison only. This does not predict the next tick or establish a winning probability.
            </p>

            <button
                className='pps-signal-card__explanation-toggle'
                onClick={() => setShowExplanation(previous => !previous)}
            >
                <span>{showExplanation ? 'Hide' : 'Show'} Statistical Notes</span>
                <span className='pps-signal-card__explanation-arrow'>{showExplanation ? '▲' : '▼'}</span>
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
        </div>
    );
};

export default SignalCard;
