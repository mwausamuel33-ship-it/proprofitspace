import { api_base } from '@/external/bot-skeleton';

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

export type TEvenOddStat = {
    even_count: number;
    odd_count: number;
    even_percentage: number;
    odd_percentage: number;
};

const isValidDigit = (d: number): boolean =>
    Number.isInteger(d) && d >= 0 && d <= 9;

export const getDecimalPlaces = (symbol?: string): number => {
    if (!symbol) return 2;

    const symbols = api_base?.active_symbols || [];
    const found = symbols.find(
        (s: any) => (s.symbol || s.underlying_symbol) === symbol
    );

    const pip = found?.pip;
    if (!pip) return 2;

    const pipString = String(pip);
    const decimalPart = pipString.split('.')[1];

    return decimalPart ? decimalPart.length : 0;
};

export const getLastDigit = (quote: number, decimals: number): number => {
    if (!Number.isFinite(quote) || !Number.isInteger(decimals) || decimals < 0 || decimals > 8) {
        return 0;
    }

    const fixed = quote.toFixed(decimals);
    const digit = Number(fixed.charAt(fixed.length - 1));

    return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : 0;
};

export const computeDigitDistribution = (digits: number[]): TDigitStat[] => {
    const validDigits = digits.filter(isValidDigit);
    const counts = new Array<number>(10).fill(0);
    const lastSeen = new Array<number>(10).fill(-1);
    const streaks = new Array<number>(10).fill(0);

    validDigits.forEach((digit, index) => {
        counts[digit]++;
        lastSeen[digit] = index;
    });

    // Current consecutive run at the end of the sequence.
    if (validDigits.length > 0) {
        const latestDigit = validDigits[validDigits.length - 1];
        for (let i = validDigits.length - 1; i >= 0; i--) {
            if (validDigits[i] !== latestDigit) break;
            streaks[latestDigit]++;
        }
    }

    const total = validDigits.length;
    const expectedProbability = 0.1;
    const standardError = total > 0
        ? Math.sqrt((expectedProbability * (1 - expectedProbability)) / total)
        : 0;

    return counts.map((count, digit) => {
        const observedProbability = total > 0 ? count / total : 0;
        const zScore = standardError > 0
            ? (observedProbability - expectedProbability) / standardError
            : 0;

        return {
            digit,
            count,
            percentage: Number((observedProbability * 100).toFixed(1)),
            z_score: Number(zScore.toFixed(2)),
            deviation: Number(((observedProbability - expectedProbability) * 100).toFixed(1)),
            is_hot: total > 0 && observedProbability > 0.115,
            is_cold: total > 0 && observedProbability < 0.085,
            streak: streaks[digit],
            last_seen: lastSeen[digit],
        };
    });
};

export const getMostFrequentDigit = (stats: TDigitStat[]): number | null => {
    if (!stats.length) return null;
    return stats.reduce((max, curr) => curr.count > max.count ? curr : max, stats[0]).digit;
};

export const getLeastFrequentDigit = (stats: TDigitStat[]): number | null => {
    if (!stats.length) return null;
    return stats.reduce((min, curr) => curr.count < min.count ? curr : min, stats[0]).digit;
};

export const computeEvenOdd = (digits: number[]): TEvenOddStat => {
    const validDigits = digits.filter(isValidDigit);
    const total = validDigits.length;
    const evenCount = validDigits.filter(d => d % 2 === 0).length;
    const oddCount = total - evenCount;

    return {
        even_count: evenCount,
        odd_count: oddCount,
        even_percentage: total ? Number(((evenCount / total) * 100).toFixed(1)) : 0,
        odd_percentage: total ? Number(((oddCount / total) * 100).toFixed(1)) : 0,
    };
};

export const getSyntheticMarkets = (): { symbol: string; display_name: string }[] => {
    const symbols = api_base?.active_symbols || [];

    return symbols
        .filter((s: any) => s.market === 'synthetic_index')
        .map((s: any) => ({
            symbol: s.symbol || s.underlying_symbol,
            display_name: s.display_name || s.symbol,
        }))
        .filter((s: any) => Boolean(s.symbol))
        .sort((a, b) => a.display_name.localeCompare(b.display_name));
};

export const getScannableMarkets = (): { symbol: string; display_name: string }[] => {
    const symbols = api_base?.active_symbols || [];
    const scannableSubmarkets = new Set(['random_index', 'jump_index']);

    return symbols
        .filter((s: any) =>
            s.market === 'synthetic_index' &&
            scannableSubmarkets.has(s.submarket)
        )
        .map((s: any) => ({
            symbol: s.symbol || s.underlying_symbol,
            display_name: s.display_name || s.symbol,
        }))
        .filter((s: any) => Boolean(s.symbol))
        .sort((a, b) => a.display_name.localeCompare(b.display_name));
};
