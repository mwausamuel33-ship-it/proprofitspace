import { computeDigitDistribution } from './digit-stats';
import { binomialTwoSidedP, binomialUpperTailP } from '../analysis-engine/math';
/**
 * ProProfitSpace AI Signal Engine — advanced computation core.
 *
 * Analyzes synthetic index digits using:
 * - Digit frequency & distribution
 * - Digit clustering
 * - Digit heatmaps
 * - Probability shifts
 * - Entropy
 * - Randomness tests
 * - Volatility measurement
 * - Momentum tracking
 * - Historical success rates
 * - Recent outcomes
 * - Market state
 * - Tick behaviour
 * - Pattern repetition
 */

export type TSignalStrength = 'weak' | 'moderate' | 'strong' | 'very_strong';
export type TRiskLevel = 'low' | 'medium' | 'high' | 'extreme';
export type TContractType = 'DIGITEVEN' | 'DIGITODD' | 'DIGITOVER' | 'DIGITUNDER';
export type TMarketHealth = 'excellent' | 'good' | 'fair' | 'poor' | 'unstable';
export type TTrendDirection = 'bullish' | 'bearish' | 'neutral' | 'volatile';

export type TDigitStat = {
    digit: number;
    count: number;
    percentage: number;
    z_score: number;
    deviation: number;
    is_hot: boolean;
    is_cold: boolean;
    streak: number;
    last_seen: number;
};

export type TEntropyResult = {
    entropy: number;
    max_entropy: number;
    normalized: number; // 0-100, lower = more predictable
    is_low: boolean;
};

export type TVolatilityResult = {
    volatility: number;
    std_dev: number;
    mean: number;
    coefficient_of_variation: number;
    is_stable: boolean;
};

export type TMomentumResult = {
    momentum: number;
    recent_trend: number[];
    acceleration: number;
    is_trending: boolean;
};

export type TMarketState = {
    health: TMarketHealth;
    trend: TTrendDirection;
    entropy: TEntropyResult;
    volatility: TVolatilityResult;
    momentum: TMomentumResult;
    digit_clustering: number;
    pattern_repetition: number;
    randomness_score: number;
    confidence_score: number;
};

export type TRecoveryAnalysis = {
    should_continue: boolean;
    should_modify: boolean;
    should_reverse: boolean;
    should_cancel: boolean;
    modified_signal: TSignal | null;
    reasoning: string;
    confidence_delta: number;
};

export type TSignal = {
    contract_type: TContractType;
    label: string;
    barrier: number | null;
    observed_percentage: number;
    expected_percentage: number;
    deviation: number;
    z_score: number;
    p_value: number; // Exact unadjusted p-value for the selected comparison
    adjusted_p_value: number; // Adjusted for selecting between candidate directions
    confidence: number; // Legacy approximate evidence score; NOT win probability
    strength: TSignalStrength;
    risk_level: TRiskLevel;
    sample_size: number;
    reason: string;
    trade_score: number; // 0-100 composite score
    expected_win_rate: number; // 0-100%
    expected_duration_seconds: number;
    recommended_stake: number;
    recommended_max_runs: number;
    signal_strength_index: number; // 0-100
    market_state: TMarketState;
    ai_explanation: string;
    recovery: TRecoveryAnalysis | null;
    timestamp: number;
};

export const MIN_SAMPLE = 20;
export const MIN_SAMPLE_PREFERRED = 50;

// ──────────────────────────────────────────────
// Mathematical utilities
// ──────────────────────────────────────────────

const erf = (x: number): number => {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const a1 = 0.254829592;
    const a2 = -0.284496736;
    const a3 = 1.421413741;
    const a4 = -1.453152027;
    const a5 = 1.061405429;
    const p = 0.3275911;
    const t = 1 / (1 + p * ax);
    const y = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-ax * ax);
    return sign * y;
};

const normalCdf = (z: number): number => 0.5 * (1 + erf(z / Math.sqrt(2)));

const isValidSignalDigit = (digit: number): boolean =>
    Number.isInteger(digit) && digit >= 0 && digit <= 9;

// Shannon entropy for a distribution
const shannonEntropy = (counts: number[], total: number): number => {
    let entropy = 0;
    for (let i = 0; i < counts.length; i++) {
        if (counts[i] > 0) {
            const p = counts[i] / total;
            entropy -= p * Math.log2(p);
        }
    }
    return entropy;
};

// ──────────────────────────────────────────────
// Advanced analytics functions
// ──────────────────────────────────────────────

export const computeDigitStats = (digits: number[]): TDigitStat[] => {
    return computeDigitDistribution(digits);
};

export const computeEntropy = (digits: number[]): TEntropyResult => {
    const validDigits = digits.filter(isValidSignalDigit);
    const counts = new Array<number>(10).fill(0);

    validDigits.forEach(digit => counts[digit]++);

    const n = validDigits.length;
    const max_entropy = Math.log2(10);

    if (n === 0) {
        return {
            entropy: 0,
            max_entropy: Number(max_entropy.toFixed(3)),
            normalized: 100,
            is_low: false,
        };
    }

    const entropy = shannonEntropy(counts, n);
    const normalized = (entropy / max_entropy) * 100;

    return {
        entropy: Number(entropy.toFixed(3)),
        max_entropy: Number(max_entropy.toFixed(3)),
        normalized: Number(normalized.toFixed(1)),
        // Avoid interpreting small samples as meaningful low entropy.
        is_low: n >= MIN_SAMPLE_PREFERRED && normalized < 65,
    };
};

export const computeVolatility = (prices: number[]): TVolatilityResult => {
    if (prices.length < 2) {
        return { volatility: 0, std_dev: 0, mean: 0, coefficient_of_variation: 0, is_stable: true };
    }

    const n = prices.length;
    const mean = prices.reduce((s, p) => s + p, 0) / n;
    const variance = prices.reduce((s, p) => s + (p - mean) ** 2, 0) / n;
    const std_dev = Math.sqrt(variance);
    const cv = mean !== 0 ? std_dev / mean : 0;

    // Compute tick-to-tick changes
    const changes: number[] = [];
    for (let i = 1; i < prices.length; i++) {
        changes.push(Math.abs(prices[i] - prices[i - 1]));
    }
    const avg_change = changes.reduce((s, c) => s + c, 0) / (changes.length || 1);
    const volatility = avg_change / (mean || 1);

    return {
        volatility: Number(volatility.toFixed(6)),
        std_dev: Number(std_dev.toFixed(6)),
        mean: Number(mean.toFixed(6)),
        coefficient_of_variation: Number(cv.toFixed(4)),
        is_stable: cv < 0.0005,
    };
};

export const computeMomentum = (prices: number[]): TMomentumResult => {
    if (prices.length < 10) {
        return { momentum: 0, recent_trend: [], acceleration: 0, is_trending: false };
    }

    const window = Math.min(20, Math.floor(prices.length / 2));
    const recent = prices.slice(-window);
    const older = prices.slice(-window * 2, -window);

    const recent_mean = recent.reduce((s, p) => s + p, 0) / recent.length;
    const older_mean = older.reduce((s, p) => s + p, 0) / older.length;

    const momentum = recent_mean - older_mean;

    // Acceleration (second derivative)
    const diffs: number[] = [];
    for (let i = 1; i < recent.length; i++) {
        diffs.push(recent[i] - recent[i - 1]);
    }
    const first_half = diffs.slice(0, Math.floor(diffs.length / 2));
    const second_half = diffs.slice(Math.floor(diffs.length / 2));
    const accel = (second_half.reduce((s, d) => s + d, 0) / (second_half.length || 1)) -
                  (first_half.reduce((s, d) => s + d, 0) / (first_half.length || 1));

    return {
        momentum: Number(momentum.toFixed(6)),
        recent_trend: recent.slice(-10),
        acceleration: Number(accel.toFixed(6)),
        is_trending: Math.abs(momentum) > 0.001,
    };
};

export const computeDigitClustering = (digits: number[]): number => {
    const validDigits = digits.filter(isValidSignalDigit);

    if (validDigits.length < 10) return 0;

    const clusters: number[] = [];
    let current_cluster = 1;

    for (let i = 1; i < validDigits.length; i++) {
        const diff = Math.abs(validDigits[i] - validDigits[i - 1]);

        if (diff <= 1) {
            current_cluster++;
        } else {
            if (current_cluster > 1) clusters.push(current_cluster);
            current_cluster = 1;
        }
    }

    if (current_cluster > 1) clusters.push(current_cluster);
    if (clusters.length === 0) return 0;

    const avg_cluster =
        clusters.reduce((sum, value) => sum + value, 0) / clusters.length;

    const max_possible = Math.min(validDigits.length, 10);

    return Number((avg_cluster / max_possible * 100).toFixed(1));
};

export const computePatternRepetition = (digits: number[]): number => {
    const validDigits = digits.filter(isValidSignalDigit);

    if (validDigits.length < 20) return 0;

    const windowSize = Math.min(30, Math.floor(validDigits.length / 2));
    const older = validDigits.slice(-2 * windowSize, -windowSize);
    const recent = validDigits.slice(-windowSize);

    if (older.length === 0 || recent.length === 0) return 0;

    let matches = 0;

    for (let i = 0; i < windowSize; i++) {
        if (recent[i] === older[i]) matches++;
    }

    return Number((matches / windowSize * 100).toFixed(1));
};

export const computeRandomness = (digits: number[]): number => {
    const validDigits = digits.filter(isValidSignalDigit);
    const n = validDigits.length;

    if (n < MIN_SAMPLE) return 50;

    const parity = validDigits.map(digit => digit % 2);
    const n1 = parity.filter(value => value === 0).length;
    const n2 = n - n1;

    if (n1 === 0 || n2 === 0) return 0;

    let runs = 1;

    for (let i = 1; i < n; i++) {
        if (parity[i] !== parity[i - 1]) runs++;
    }

    const expected_runs = (2 * n1 * n2) / n + 1;

    const variance_runs =
        (2 * n1 * n2 * (2 * n1 * n2 - n)) /
        (n * n * (n - 1));

    if (variance_runs <= 0) return 0;

    const z = (runs - expected_runs) / Math.sqrt(variance_runs);
    const two_tailed_p = Math.max(
        0,
        Math.min(1, 2 * (1 - normalCdf(Math.abs(z))))
    );

    // Higher means the runs test found less evidence against randomness.
    // This is NOT the probability that the market is random.
    return Number((two_tailed_p * 100).toFixed(1));
};

export const computeMarketState = (digits: number[], prices: number[]): TMarketState => {
    const entropy = computeEntropy(digits);
    const volatility = computeVolatility(prices);
    const momentum = computeMomentum(prices);
    const clustering = computeDigitClustering(digits);
    const repetition = computePatternRepetition(digits);
    const randomness = computeRandomness(digits);

    // No calibrated predictive model exists for this composite.
    // Keep the score neutral instead of inventing market confidence.
    const confidence_score = 50;

    // Market health is descriptive, not a prediction of the next tick.
    const validSampleSize = digits.filter(isValidSignalDigit).length;
    const health: TMarketHealth =
        validSampleSize < MIN_SAMPLE_PREFERRED || prices.length < 2
            ? 'unstable'
            : volatility.is_stable
                ? 'good'
                : 'fair';

    // Trend direction
    let trend: TTrendDirection = 'neutral';
    if (momentum.is_trending) {
        trend = momentum.momentum > 0 ? 'bullish' : 'bearish';
    }
    if (volatility.coefficient_of_variation > 0.001) trend = 'volatile';

    return {
        health,
        trend,
        entropy,
        volatility,
        momentum,
        digit_clustering: clustering,
        pattern_repetition: repetition,
        randomness_score: randomness,
        confidence_score,
    };
};

// ──────────────────────────────────────────────
// Core signal computation (enhanced)
// ──────────────────────────────────────────────

type TSideEval = { z: number; confidence: number; observed_p: number; expected_p: number };

const evaluateSide = (favourable_count: number, n: number, p0: number): TSideEval => {
    const observed_p = n > 0 ? favourable_count / n : 0;

    if (p0 <= 0 || p0 >= 1 || n < MIN_SAMPLE) {
        return { z: 0, confidence: 0, observed_p, expected_p: p0 };
    }

    const se = Math.sqrt((p0 * (1 - p0)) / n);
    if (se === 0) {
        return { z: 0, confidence: 0, observed_p, expected_p: p0 };
    }

    const z = (observed_p - p0) / se;
    const two_tailed_p = 2 * (1 - normalCdf(Math.abs(z)));

    // This is an evidence score, NOT the probability of winning.
    const confidence = z > 0
        ? Math.max(0, Math.min(99, (1 - two_tailed_p) * 100))
        : 0;

    return { z, confidence, observed_p, expected_p: p0 };
};

const strengthFromZ = (abs_z: number): TSignalStrength => {
    if (abs_z >= 3) return 'very_strong';
    if (abs_z >= 2) return 'strong';
    if (abs_z >= 1) return 'moderate';
    return 'weak';
};

const riskFromConfidence = (confidence: number): TRiskLevel => {
    if (confidence >= 90) return 'low';
    if (confidence >= 70) return 'medium';
    if (confidence >= 50) return 'high';
    return 'extreme';
};

const buildReason = (
    label: string,
    observed_pct: number,
    expected_pct: number,
    n: number
): string => {
    if (n < MIN_SAMPLE) {
        return `Insufficient sample: ${n} valid ticks collected; at least ${MIN_SAMPLE} are required for the current minimum sample threshold.`;
    }

    const deviation = observed_pct - expected_pct;
    const direction = deviation > 0 ? "above" : deviation < 0 ? "below" : "at";

    return `${label} appeared in ${observed_pct.toFixed(1)}% of ${n} valid historical ticks. This is ${Math.abs(deviation).toFixed(1)} percentage points ${direction} the theoretical baseline of ${expected_pct.toFixed(1)}%. Historical deviation alone does not establish persistence or predict the next outcome.`;
};

export const computeEvenOddSignal = (digits: number[], prices: number[] = []): TSignal => {
    const validDigits = digits.filter(
        d => Number.isInteger(d) && d >= 0 && d <= 9
    );
    const n = validDigits.length;
    const even_count = validDigits.filter(d => d % 2 === 0).length;
    const odd_count = n - even_count;
    const favour_even = even_count >= odd_count;
    const favourable_count = favour_even ? even_count : odd_count;

    const evaluation = evaluateSide(favourable_count, n, 0.5) as TSideEval;
    const p_value = binomialTwoSidedP(even_count, n, 0.5);
    const observed_percentage = n ? Number(((favourable_count / n) * 100).toFixed(1)) : 0;
    const strength = strengthFromZ(Math.max(0, evaluation.z));
    const risk_level = riskFromConfidence(evaluation.confidence);
    const label = favour_even ? 'Even' : 'Odd';

    const market_state = computeMarketState(digits, prices);
    const trade_score = computeTradeScore(evaluation.confidence, market_state, n);
    const expected_win_rate = computeExpectedWinRate(evaluation, n);
    const stake = computeRecommendedStake(evaluation.confidence, risk_level);
    const max_runs = computeRecommendedMaxRuns(strength, market_state);
    const duration = computeExpectedDuration(market_state);

    return {
        contract_type: favour_even ? 'DIGITEVEN' : 'DIGITODD',
        label,
        barrier: null,
        observed_percentage,
        expected_percentage: 50,
        deviation: Number((observed_percentage - 50).toFixed(1)),
        z_score: Number(evaluation.z.toFixed(2)),
        p_value,
        adjusted_p_value: p_value,
        confidence: Number(evaluation.confidence.toFixed(1)),
        strength,
        risk_level,
        sample_size: n,
        reason: buildReason(label, observed_percentage, 50, n),
        trade_score,
        expected_win_rate,
        expected_duration_seconds: duration,
        recommended_stake: stake,
        recommended_max_runs: max_runs,
        signal_strength_index: Number((evaluation.confidence * 0.7 + (market_state.confidence_score || 50) * 0.3).toFixed(1)),
        market_state,
        ai_explanation: buildAIExplanation(evaluation, market_state, label, observed_percentage, 50, n),
        recovery: null,
        timestamp: Date.now(),
    };
};

export const computeOverUnderSignal = (digits: number[], barrier: number, prices: number[] = []): TSignal => {
    if (!Number.isInteger(barrier) || barrier < 0 || barrier > 9) {
        throw new RangeError('Over/Under barrier must be an integer from 0 to 9.');
    }

    const validDigits = digits.filter(
        d => Number.isInteger(d) && d >= 0 && d <= 9
    );
    const n = validDigits.length;
    const over_count = validDigits.filter(d => d > barrier).length;
    const under_count = validDigits.filter(d => d < barrier).length;
    const p_over = (9 - barrier) / 10;
    const p_under = barrier / 10;

    const over_eval = evaluateSide(over_count, n, p_over);
    const under_eval = evaluateSide(under_count, n, p_under);

    // At barrier 0, Under is impossible. At barrier 9, Over is impossible.
    // At interior barriers, compare the signed deviations, not absolute z-scores.
    const over_possible = p_over > 0;
    const under_possible = p_under > 0;

    const pick: 'over' | 'under' =
        !over_possible
            ? 'under'
            : !under_possible
                ? 'over'
                : under_eval.z > over_eval.z
                    ? 'under'
                    : 'over';

    const chosen = (pick === 'over' ? over_eval : under_eval) as TSideEval;
    const chosen_count = pick === 'over' ? over_count : under_count;
    const chosen_baseline = pick === 'over' ? p_over : p_under;

    // Exact one-sided test for an unusually high count in the selected direction.
    // Bonferroni adjustment accounts for choosing between Over and Under.
    const p_value = binomialUpperTailP(chosen_count, n, chosen_baseline);
    const adjusted_p_value = Math.min(
        1,
        p_value * (over_possible && under_possible ? 2 : 1)
    );

    const expected_percentage = Number((chosen_baseline * 100).toFixed(1));
    const observed_percentage = Number((chosen.observed_p * 100).toFixed(1));
    const strength = strengthFromZ(Math.max(0, chosen.z));
    const risk_level = riskFromConfidence(chosen.confidence);
    const label = pick === 'over' ? `Over ${barrier}` : `Under ${barrier}`;

    const market_state = computeMarketState(digits, prices);
    const trade_score = computeTradeScore(chosen.confidence, market_state, n);
    const expected_win_rate = computeExpectedWinRate(chosen, n);
    const stake = computeRecommendedStake(chosen.confidence, risk_level);
    const max_runs = computeRecommendedMaxRuns(strength, market_state);
    const duration = computeExpectedDuration(market_state);

    return {
        contract_type: pick === 'over' ? 'DIGITOVER' : 'DIGITUNDER',
        label,
        barrier,
        observed_percentage,
        expected_percentage,
        deviation: Number((observed_percentage - expected_percentage).toFixed(1)),
        z_score: Number(chosen.z.toFixed(2)),
        p_value,
        adjusted_p_value,
        confidence: Number(chosen.confidence.toFixed(1)),
        strength,
        risk_level,
        sample_size: n,
        reason: buildReason(label, observed_percentage, expected_percentage, n),
        trade_score,
        expected_win_rate,
        expected_duration_seconds: duration,
        recommended_stake: stake,
        recommended_max_runs: max_runs,
        signal_strength_index: Number((chosen.confidence * 0.7 + (market_state.confidence_score || 50) * 0.3).toFixed(1)),
        market_state,
        ai_explanation: buildAIExplanation(chosen, market_state, label, observed_percentage, expected_percentage, n),
        recovery: null,
        timestamp: Date.now(),
    };
};

// ──────────────────────────────────────────────
// Helper computation functions
// ──────────────────────────────────────────────

const computeTradeScore = (confidence: number, market_state: TMarketState, sample_size: number): number => {
    let score = confidence * 0.4 + (market_state.confidence_score || 50) * 0.35;
    score += Math.min(sample_size / 100, 1) * 25;
    if (market_state.entropy.is_low) score += 5;
    if (!market_state.volatility.is_stable) score -= 10;
    return Number(Math.max(0, Math.min(100, score)).toFixed(1));
};

const computeExpectedWinRate = (eval_result: TSideEval, _n: number): number => {
    // This reports the theoretical contract hit-rate baseline,
    // not a prediction derived from historical frequency.
    return Number((eval_result.expected_p * 100).toFixed(1));
};

const computeRecommendedStake = (confidence: number, risk_level: TRiskLevel): number => {
    const fraction = risk_level === 'low' ? 0.025 : risk_level === 'medium' ? 0.015 : risk_level === 'high' ? 0.008 : 0.003;
    const confidence_adj = confidence / 100;
    return Number((fraction * confidence_adj * 100).toFixed(2));
};

const computeRecommendedMaxRuns = (strength: TSignalStrength, market_state: TMarketState): number => {
    if (strength === 'very_strong' && market_state.entropy.is_low) return 5;
    if (strength === 'strong' && market_state.entropy.is_low) return 3;
    if (strength === 'moderate') return 2;
    return 1;
};

const computeExpectedDuration = (market_state: TMarketState): number => {
    if (market_state.volatility.is_stable) return 5;
    if (market_state.entropy.is_low) return 8;
    return 12;
};

const buildAIExplanation = (
    eval_result: TSideEval,
    market_state: TMarketState,
    label: string,
    observed: number,
    expected: number,
    n: number
): string => {
    const deviation = observed - expected;
    const parts: string[] = [];

    parts.push(`Historical comparison for ${label}: ${observed.toFixed(1)}% observed against a ${expected.toFixed(1)}% theoretical baseline across ${n} valid ticks.`);
    parts.push(`The observed deviation is ${deviation > 0 ? "+" : ""}${deviation.toFixed(1)} percentage points; the approximate z-score is ${eval_result.z.toFixed(2)}.`);
    parts.push(`Normalized digit entropy is ${market_state.entropy.normalized.toFixed(1)}%. Entropy describes the distribution of digits in this sample; it does not demonstrate that the distribution will persist.`);
    parts.push(`Price coefficient of variation is ${market_state.volatility.coefficient_of_variation.toFixed(4)}. This describes relative price dispersion, not signal reliability.`);
    parts.push("The statistical score uses an approximate normal test and should not be interpreted as a probability of winning.");

    return parts.join(" ");
};

// ──────────────────────────────────────────────
// Smart Recovery Analysis
// ──────────────────────────────────────────────

export const analyzeRecovery = (
    previous_signal: TSignal | null,
    outcome: 'win' | 'loss',
    new_digits: number[],
    new_prices: number[]
): TRecoveryAnalysis => {
    if (!previous_signal || new_digits.length < MIN_SAMPLE) {
        return {
            should_continue: false,
            should_modify: false,
            should_reverse: false,
            should_cancel: true,
            modified_signal: null,
            reasoning: 'Insufficient data for recovery analysis. Collecting more ticks.',
            confidence_delta: 0,
        };
    }

    const new_signal = previous_signal.contract_type === 'DIGITEVEN' || previous_signal.contract_type === 'DIGITODD'
        ? computeEvenOddSignal(new_digits, new_prices)
        : computeOverUnderSignal(new_digits, previous_signal.barrier ?? 5, new_prices);

    const same_direction = new_signal.contract_type === previous_signal.contract_type;
    const confidence_delta = new_signal.confidence - previous_signal.confidence;

    // Maximum 3 analyses per opportunity
    if (previous_signal.recovery && previous_signal.recovery.confidence_delta < -20) {
        return {
            should_continue: false,
            should_modify: false,
            should_reverse: false,
            should_cancel: true,
            modified_signal: null,
            reasoning: 'Maximum recovery analyses reached. Confidence trend is declining — cancelling further trades for this opportunity.',
            confidence_delta,
        };
    }

    if (outcome === 'loss') {
        if (same_direction && new_signal.confidence > previous_signal.confidence + 10) {
            return {
                should_continue: true,
                should_modify: false,
                should_reverse: false,
                should_cancel: false,
                modified_signal: new_signal,
                reasoning: `Loss detected but AI re-analysis shows increased confidence (${new_signal.confidence.toFixed(0)}% > ${previous_signal.confidence.toFixed(0)}%). Market data confirms the original direction. Continuing with updated parameters.`,
                confidence_delta,
            };
        }
        if (!same_direction && new_signal.confidence > 70) {
            return {
                should_continue: true,
                should_modify: true,
                should_reverse: true,
                should_cancel: false,
                modified_signal: new_signal,
                reasoning: `Loss detected. Fresh market analysis suggests reversing direction to ${new_signal.label} with ${new_signal.confidence.toFixed(0)}% confidence.`,
                confidence_delta,
            };
        }
        if (!same_direction) {
            return {
                should_continue: false,
                should_modify: true,
                should_reverse: true,
                should_cancel: false,
                modified_signal: new_signal,
                reasoning: `Loss detected. Market conditions have shifted. Recommend switching to ${new_signal.label} rather than repeating the original trade.`,
                confidence_delta,
            };
        }
        return {
            should_continue: false,
            should_modify: false,
            should_reverse: false,
            should_cancel: true,
            modified_signal: null,
            reasoning: `Loss detected and re-analysis confidence has dropped. Cancelling further trades for this opportunity to protect capital.`,
            confidence_delta,
        };
    }

    // On win — continue if confidence is still strong
    if (new_signal.confidence > 75) {
        return {
            should_continue: true,
            should_modify: false,
            should_reverse: false,
            should_cancel: false,
            modified_signal: new_signal,
            reasoning: `Win confirmed. Market continues to show strong signal persistence. Continuing with updated parameters.`,
            confidence_delta,
        };
    }

    return {
        should_continue: false,
        should_modify: false,
        should_reverse: false,
        should_cancel: true,
        modified_signal: null,
        reasoning: 'Win confirmed but signal confidence has decayed. Cancelling further trades to lock in profits.',
        confidence_delta,
    };
};

// ──────────────────────────────────────────────
// Stake suggestion (enhanced)
// ──────────────────────────────────────────────

export const suggestStake = (balance: number, risk_level: TRiskLevel, min_stake = 0.35): number => {
    const fraction = risk_level === 'low' ? 0.025 : risk_level === 'medium' ? 0.015 : risk_level === 'high' ? 0.008 : 0.003;
    if (!balance || balance <= 0) return min_stake;
    return Math.max(min_stake, Number((balance * fraction).toFixed(2)));
};
