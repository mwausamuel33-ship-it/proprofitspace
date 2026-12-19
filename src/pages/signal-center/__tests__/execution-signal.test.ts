import { toExecutionSignal } from '../execution-signal';
import type { Candidate } from '../signal-engine';
import type { TRunOptions } from '@/hooks/use-signal-bot-runner';

const settings: TRunOptions = {
    stake: 0.5,
    maxRuns: 5,
    maxRecovery: 3,
    takeProfit: 5,
    stopLoss: 10,
    martingale: 2,
    recoveryBarrier: 3,
    duration: 1,
};

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
    market: '1HZ100V',
    family: 'overunder',
    contract: 'DIGITOVER',
    barrier: 1,
    label: 'Over 1',
    p: 0.9,
    zs: [],
    aligned: 11,
    meanZ: 2,
    confidence: 95,
    recent: 0.9,
    ...over,
});

describe('toExecutionSignal', () => {
    it('routes an Over 1 entry recommendation to the over1 family with the raw symbol', () => {
        const signal = toExecutionSignal(
            { candidate: candidate(), executionFamily: 'over1', symbol: '1HZ100V' },
            'DIGITOVER',
            1,
            settings
        );

        expect(signal.family).toBe('over1');
        expect(signal.contract).toBe('DIGITOVER');
        expect(signal.barrier).toBe(1);
        expect(signal.market).toBe('1HZ100V');
        expect(signal.id).toBe('1HZ100V-DIGITOVER-1');
        expect(signal.sample_size).toBeGreaterThanOrEqual(20);
        expect(signal.strength).not.toBe('weak');
        expect(signal.recommended_stake).toBe(settings.stake);
    });

    it('uses the candidate family and raw symbol when the item does not override them', () => {
        const signal = toExecutionSignal({ candidate: candidate({ family: 'evenodd', contract: 'DIGITEVEN', barrier: undefined }) }, 'DIGITEVEN', 0, settings);

        expect(signal.family).toBe('evenodd');
        expect(signal.market).toBe('1HZ100V');
        expect(signal.id).toBe('1HZ100V-DIGITEVEN-0');
    });

    it('uses the auto-selected barrier/contract passed by the settings modal', () => {
        const signal = toExecutionSignal({ candidate: candidate() }, 'DIGITUNDER', 8, settings);

        expect(signal.contract).toBe('DIGITUNDER');
        expect(signal.barrier).toBe(8);
        expect(signal.id).toBe('1HZ100V-DIGITUNDER-8');
    });

    it('refuses accumulators instead of fabricating a signal', () => {
        expect(() => toExecutionSignal({ candidate: null }, 'DIGITOVER', 1, settings)).toThrow('Accumulator execution is not available.');
    });
});