import {
    computeEvenOddSignal,
    computeOverUnderSignal,
} from '../signal-engine';

describe('signal-engine exact statistical evidence', () => {
    it('uses an exact two-sided binomial test for Even/Odd', () => {
        const digits = [
            ...Array(60).fill(2),
            ...Array(40).fill(3),
        ];

        const signal = computeEvenOddSignal(digits);

        expect(signal.label).toBe('Even');
        expect(signal.sample_size).toBe(100);
        expect(signal.p_value).toBeCloseTo(0.05688793364098016, 8);
        expect(signal.adjusted_p_value).toBeCloseTo(signal.p_value, 12);
    });

    it('never selects impossible Under 0', () => {
        const signal = computeOverUnderSignal(Array(100).fill(9), 0);

        expect(signal.contract_type).toBe('DIGITOVER');
        expect(signal.label).toBe('Over 0');
        expect(signal.expected_percentage).toBe(90);
        expect(signal.adjusted_p_value).toBeLessThanOrEqual(1);
    });

    it('never selects impossible Over 9', () => {
        const signal = computeOverUnderSignal(Array(100).fill(0), 9);

        expect(signal.contract_type).toBe('DIGITUNDER');
        expect(signal.label).toBe('Under 9');
        expect(signal.expected_percentage).toBe(90);
        expect(signal.adjusted_p_value).toBeLessThanOrEqual(1);
    });

    it('adjusts Over/Under evidence for selecting between two directions', () => {
        const digits = [
            ...Array(80).fill(9),
            ...Array(20).fill(5),
        ];

        const signal = computeOverUnderSignal(digits, 5);

        expect(signal.contract_type).toBe('DIGITOVER');
        expect(signal.p_value).toBeGreaterThanOrEqual(0);
        expect(signal.p_value).toBeLessThanOrEqual(1);
        expect(signal.adjusted_p_value).toBeCloseTo(
            Math.min(1, signal.p_value * 2),
            12
        );
    });

    it('rejects invalid barriers', () => {
        expect(() => computeOverUnderSignal([], -1)).toThrow(RangeError);
        expect(() => computeOverUnderSignal([], 10)).toThrow(RangeError);
        expect(() => computeOverUnderSignal([], 2.5)).toThrow(RangeError);
    });

    it('returns valid p-values even when the sample is below the minimum', () => {
        const signal = computeEvenOddSignal([2, 4, 6, 1, 3]);

        expect(signal.sample_size).toBe(5);
        expect(signal.confidence).toBe(0);
        expect(signal.p_value).toBeGreaterThanOrEqual(0);
        expect(signal.p_value).toBeLessThanOrEqual(1);
    });
});
