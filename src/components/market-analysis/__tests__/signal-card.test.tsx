/** @jest-environment jsdom */
import { render, screen, fireEvent } from '@testing-library/react';
import SignalCard from '../signal-card';
import type { TContractType } from '@/utils/signal-engine';

const createMockSignal = (overrides: Partial<any> = {}) => ({
    contract_type: 'DIGITOVER' as TContractType as TContractType,
    label: 'Over 5',
    barrier: 5,
    observed_percentage: 55.5,
    expected_percentage: 50.0,
    deviation: 5.5,
    z_score: 2.5,
    sample_size: 100,
    reason: 'Test reason',
    ai_explanation: 'Test AI explanation',
    confidence: 85,
    strength: 'strong' as const,
    risk_level: 'medium' as const,
    recommended_stake: 1.5,
    recommended_max_runs: 3,
    timestamp: Date.now(),
    p_value: 0.01,
    adjusted_p_value: 0.02,
    trade_score: 75,
    expected_win_rate: 55,
    expected_duration_seconds: 5,
    signal_strength_index: 80,
    market_state: {
        health: 'good' as const,
        trend: 'neutral' as const,
        entropy: { entropy: 3.2, max_entropy: 3.3, normalized: 95, is_low: false },
        volatility: { volatility: 0.001, std_dev: 0.1, mean: 100, coefficient_of_variation: 0.001, is_stable: true },
        momentum: { momentum: 0, recent_trend: [], acceleration: 0, is_trending: false },
        digit_clustering: 50,
        pattern_repetition: 50,
        randomness_score: 50,
        confidence_score: 50,
    },
    recovery: null,
    ...overrides,
});

describe('SignalCard', () => {
    const mockOnRun = jest.fn();
    const mockOnSave = jest.fn();
    const mockOnShare = jest.fn();
    const mockOnFavorite = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('Over/Under signal rendering', () => {
        it('renders direction badge for DIGITOVER', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('OVER')).toBeInTheDocument();
        });

        it('renders direction badge for DIGITUNDER', () => {
            const signal = createMockSignal({ contract_type: 'DIGITUNDER' as TContractType });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('UNDER')).toBeInTheDocument();
        });

        it('renders barrier for Over/Under signals', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, barrier: 5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('5')).toBeInTheDocument();
        });

        it('shows OVER 3 recovery for DIGITOVER', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText(/OVER 3/)).toBeInTheDocument();
        });

        it('shows UNDER 6 recovery for DIGITUNDER', () => {
            const signal = createMockSignal({ contract_type: 'DIGITUNDER' as TContractType });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText(/UNDER 6/)).toBeInTheDocument();
        });
    });

    describe('Even/Odd signal rendering', () => {
        it('renders EVEN badge for DIGITEVEN', () => {
            const signal = createMockSignal({ contract_type: 'DIGITEVEN' as TContractType, label: 'Even', barrier: null });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('EVEN')).toBeInTheDocument();
        });

        it('renders ODD badge for DIGITODD', () => {
            const signal = createMockSignal({ contract_type: 'DIGITODD' as TContractType, label: 'Odd', barrier: null });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('ODD')).toBeInTheDocument();
        });

        it('shows "Not applicable (Even/Odd)" for recovery', () => {
            const signal = createMockSignal({ contract_type: 'DIGITEVEN' as TContractType, barrier: null });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText(/Not applicable \(Even\/Odd\)/)).toBeInTheDocument();
        });

        it('does not show barrier for Even/Odd signals', () => {
            const signal = createMockSignal({ contract_type: 'DIGITEVEN' as TContractType, barrier: null });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.queryByText('—')).not.toBeInTheDocument();
        });
    });

    describe('Metrics display', () => {
        it('displays observed percentage', () => {
            const signal = createMockSignal({ observed_percentage: 55.5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('55.5%')).toBeInTheDocument();
        });

        it('displays baseline percentage', () => {
            const signal = createMockSignal({ expected_percentage: 50.0 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('50.0%')).toBeInTheDocument();
        });

        it('displays deviation with correct sign', () => {
            const signal = createMockSignal({ deviation: 5.5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('+5.5 pp')).toBeInTheDocument();
        });

        it('displays negative deviation correctly', () => {
            const signal = createMockSignal({ deviation: -3.2 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('-3.2 pp')).toBeInTheDocument();
        });

        it('displays Z-score', () => {
            const signal = createMockSignal({ z_score: 2.5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('2.50')).toBeInTheDocument();
        });

        it('displays sample size', () => {
            const signal = createMockSignal({ sample_size: 100 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('100')).toBeInTheDocument();
        });

        it('displays planned runs', () => {
            const signal = createMockSignal({ recommended_max_runs: 3 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('3')).toBeInTheDocument();
        });

        it('displays stake', () => {
            const signal = createMockSignal({ recommended_stake: 1.5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('1.50')).toBeInTheDocument();
        });

        it('displays risk level', () => {
            const signal = createMockSignal({ risk_level: 'medium' });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('Medium')).toBeInTheDocument();
        });
    });

    describe('Signal strength display', () => {
        it('displays strength label', () => {
            const signal = createMockSignal({ strength: 'strong' });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('Strong')).toBeInTheDocument();
        });

        it('displays very_strong correctly', () => {
            const signal = createMockSignal({ strength: 'very_strong' });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('Very_strong')).toBeInTheDocument();
        });
    });

    describe('Freshness display', () => {
        it('shows fresh indicator for recent signal', () => {
            const signal = createMockSignal({ timestamp: Date.now() });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText(/Fresh/)).toBeInTheDocument();
        });

        it('shows expired indicator for old signal', () => {
            const signal = createMockSignal({ timestamp: Date.now() - 6 * 60 * 1000 });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText('Expired')).toBeInTheDocument();
        });
    });

    describe('Execution eligibility', () => {
        it('shows eligible status for valid Over/Under signal', () => {
            const signal = createMockSignal({
                contract_type: 'DIGITOVER' as TContractType,
                strength: 'strong',
                sample_size: 100,
                barrier: 5,
            });
            render(<SignalCard title="Test" market="R_100" signal={signal} isDemoAccount={false} />);
            
            const eligibilityButton = screen.getByText(/Show Execution Eligibility/);
            fireEvent.click(eligibilityButton);
            
            expect(screen.getByText('✓ Eligible for execution')).toBeInTheDocument();
        });

        it('shows ineligible for Even/Odd signals', () => {
            const signal = createMockSignal({ contract_type: 'DIGITEVEN' as TContractType, strength: 'strong', sample_size: 100 });
            render(<SignalCard title="Test" market="R_100" signal={signal} isDemoAccount={false} />);
            
            const eligibilityButton = screen.getByText(/Show Execution Eligibility/);
            fireEvent.click(eligibilityButton);
            
            expect(screen.getByText('✗ Not eligible for execution')).toBeInTheDocument();
            expect(screen.getByText('Even/Odd signals execute without barrier-based recovery')).toBeInTheDocument();
        });

        it('shows ineligible for weak signal strength', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'weak', sample_size: 100, barrier: 5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} isDemoAccount={false} />);
            
            const eligibilityButton = screen.getByText(/Show Execution Eligibility/);
            fireEvent.click(eligibilityButton);
            
            expect(screen.getByText('✗ Not eligible for execution')).toBeInTheDocument();
            expect(screen.getByText(/Signal strength "weak" below execution threshold/)).toBeInTheDocument();
        });

        it('shows ineligible for insufficient sample size', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'strong', sample_size: 10, barrier: 5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} isDemoAccount={false} />);
            
            const eligibilityButton = screen.getByText(/Show Execution Eligibility/);
            fireEvent.click(eligibilityButton);
            
            expect(screen.getByText('✗ Not eligible for execution')).toBeInTheDocument();
            expect(screen.getByText(/Insufficient sample size/)).toBeInTheDocument();
        });

        it('shows ineligible for demo account', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'strong', sample_size: 100, barrier: 5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} isDemoAccount={true} />);
            
            const eligibilityButton = screen.getByText(/Show Execution Eligibility/);
            fireEvent.click(eligibilityButton);
            
            expect(screen.getByText('✗ Not eligible for execution')).toBeInTheDocument();
            expect(screen.getByText('Demo account restriction: execution disabled')).toBeInTheDocument();
        });

        it('shows ineligible for expired signal', () => {
            const signal = createMockSignal({ 
                contract_type: 'DIGITOVER' as TContractType, 
                strength: 'strong', 
                sample_size: 100, 
                barrier: 5,
                timestamp: Date.now() - 6 * 60 * 1000
            });
            render(<SignalCard title="Test" market="R_100" signal={signal} isDemoAccount={false} />);
            
            const eligibilityButton = screen.getByText(/Show Execution Eligibility/);
            fireEvent.click(eligibilityButton);
            
            expect(screen.getByText('✗ Not eligible for execution')).toBeInTheDocument();
            expect(screen.getByText('Signal expired (older than 5 minutes)')).toBeInTheDocument();
        });
    });

    describe('Run button state', () => {
        it('disables run button for Even/Odd signals', () => {
            const signal = createMockSignal({ contract_type: 'DIGITEVEN' as TContractType, strength: 'strong', sample_size: 100 });
            render(<SignalCard title="Test" market="R_100" signal={signal} onRun={mockOnRun} isDemoAccount={false} />);
            
            const runButton = screen.getByText('RUN');
            expect(runButton).toBeDisabled();
        });

        it('enables run button for eligible Over/Under signal', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'strong', sample_size: 100, barrier: 5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} onRun={mockOnRun} isDemoAccount={false} />);
            
            const runButton = screen.getByText('RUN');
            expect(runButton).not.toBeDisabled();
        });

        it('disables run button for weak signal', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'weak', sample_size: 100, barrier: 5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} onRun={mockOnRun} isDemoAccount={false} />);
            
            const runButton = screen.getByText('RUN');
            expect(runButton).toBeDisabled();
        });

        it('calls onRun when button clicked for eligible signal', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'strong', sample_size: 100, barrier: 5 });
            render(<SignalCard title="Test" market="R_100" signal={signal} onRun={mockOnRun} isDemoAccount={false} />);
            
            const runButton = screen.getByText('RUN');
            fireEvent.click(runButton);
            
            // Now the settings modal is open, find the submit button and click it
            const submitButton = screen.getByText('Run Signal');
            fireEvent.click(submitButton);
            
            expect(mockOnRun).toHaveBeenCalledWith(signal, expect.any(Object));
        });

        it('does not call onRun when button clicked for ineligible signal', () => {
            const signal = createMockSignal({ contract_type: 'DIGITEVEN' as TContractType, strength: 'strong', sample_size: 100 });
            render(<SignalCard title="Test" market="R_100" signal={signal} onRun={mockOnRun} isDemoAccount={false} />);
            
            const runButton = screen.getByText('RUN');
            fireEvent.click(runButton);
            
            expect(mockOnRun).not.toHaveBeenCalled();
        });
    });

    describe('Execution status display', () => {
        it('shows running status when executing', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'strong', sample_size: 100, barrier: 5 });
            render(<SignalCard 
                title="Test" 
                market="R_100" 
                signal={signal} 
                isExecuted={true}
                executionStatus="running"
                isRunningSignal={true}
            />);
            
            expect(screen.getByText(/Running/)).toBeInTheDocument();
        });

        it('shows completed status', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'strong', sample_size: 100, barrier: 5 });
            render(<SignalCard 
                title="Test" 
                market="R_100" 
                signal={signal} 
                isExecuted={true}
                executionStatus="completed"
            />);
            
            expect(screen.getByText('COMPLETED')).toBeInTheDocument();
        });

        it('shows error status', () => {
            const signal = createMockSignal({ contract_type: 'DIGITOVER' as TContractType, strength: 'strong', sample_size: 100, barrier: 5 });
            render(<SignalCard 
                title="Test" 
                market="R_100" 
                signal={signal} 
                isExecuted={true}
                executionStatus="error"
            />);
            
            expect(screen.getByText('ERROR')).toBeInTheDocument();
        });
    });

    describe('Disclaimer', () => {
        it('displays the disclaimer text', () => {
            const signal = createMockSignal();
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            expect(screen.getByText(/Historical frequency comparison only/)).toBeInTheDocument();
        });
    });

    describe('Explanation toggle', () => {
        it('shows statistical notes when toggled', () => {
            const signal = createMockSignal({ reason: 'Test reason', ai_explanation: 'Test AI' });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            
            const toggleButton = screen.getByText(/Show Statistical Notes/);
            fireEvent.click(toggleButton);
            
            expect(screen.getByText('Test reason')).toBeInTheDocument();
            expect(screen.getByText('Test AI')).toBeInTheDocument();
        });

        it('hides statistical notes when toggled again', () => {
            const signal = createMockSignal({ reason: 'Test reason', ai_explanation: 'Test AI' });
            render(<SignalCard title="Test" market="R_100" signal={signal} />);
            
            const toggleButton = screen.getByText(/Show Statistical Notes/);
            fireEvent.click(toggleButton);
            fireEvent.click(toggleButton);
            
            expect(screen.queryByText('Test reason')).not.toBeInTheDocument();
        });
    });
});