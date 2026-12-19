import type { Candidate } from './signal-engine';
import type { TRunOptions, TSignal } from '@/hooks/use-signal-bot-runner';

/** The execution-relevant slice of a suggestion item. */
export type ExecutionFamily = NonNullable<TSignal['family']>;

export type ExecutionItem = {
    candidate: Candidate | null;
    /** Over 1 entry bots are a distinct bot even when the underlying candidate is Over/Under. */
    executionFamily?: ExecutionFamily;
    /** Raw Deriv symbol for the trade. Display names are UI-only and must not reach the bot. */
    symbol?: string;
};

export type ExecutionOutcome = { status: 'pending' | 'running' | 'completed' | 'stopped' | 'error'; error?: string };

const STOP_LIKE_MESSAGES = new Set<string>(['AUTO_TRADE_STOPPED', 'The bot did not start.']);

/** Turn a runner rejection / final state into the single status a UI card should show.
 * Never fabricate a "completed": absent execution state plus a stop-like message is Stopped,
 * everything else is Error with the runner's error (or the rejection message) kept intact. */
export const resolveExecutionOutcome = (
    message: string | undefined,
    finalState: { status?: string; error?: string } | undefined,
): ExecutionOutcome => {
    if (finalState?.status === 'stopped') return { status: 'stopped', error: finalState.error };
    if (finalState?.status === 'completed') return { status: 'completed', error: finalState.error };
    if (finalState?.status === 'pending' || finalState?.status === 'running') return { status: 'running', error: message };
    if (finalState?.status === 'error') return { status: 'error', error: finalState.error ?? message ?? 'Execution failed' };
    const text = message ?? 'Execution failed';
    if (STOP_LIKE_MESSAGES.has(text)) return { status: 'stopped', error: text };
    return { status: 'error', error: text };
};

/**
 * Build the exact TSignal the runner preloads into the Bot Builder.
 * The runner identifies a recommendation by market(raw symbol) + contract + barrier,
 * so the id and the market passed to runSignal must use the raw symbol, not the display name.
 */
export const toExecutionSignal = (
    item: ExecutionItem,
    contract: string,
    barrier: number,
    settings: TRunOptions
): TSignal => {
    if (!item.candidate) throw new Error('Accumulator execution is not available.');

    const c = item.candidate;
    const family = item.executionFamily ?? c.family;
    const symbol = item.symbol ?? c.market;
    const signalId = `${symbol}-${contract}-${barrier}`;

    return {
        id: signalId,
        timestamp: Date.now(),
        expiresAt: Date.now() + 5 * 60 * 1000,
        market: symbol,
        family,
        contract,
        barrier,
        label: `${family} ${c.label}`,
        trigger: { contract, barrier, label: c.label },
        confidence: c.confidence,
        z: c.meanZ ?? 0,
        expected: c.p ?? 0,
        reasons: [],
        sample_size: 1000,
        strength: c.confidence >= 90 ? 'very_strong' : c.confidence >= 80 ? 'strong' : 'moderate',
        recommended_stake: settings.stake,
    };
};