import { useCallback, useRef, useState } from 'react';
import { load } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { TSignal } from '@/utils/signal-engine';
import overUnderSignalBotXml from '@/xml/over-under-signal-bot.xml';
import evenOddSignalBotXml from '@/xml/even-odd-signal-bot.xml';

export type TSignalExecutionState = {
    signalId: string;
    status: 'pending' | 'running' | 'completed' | 'stopped' | 'error';
    startedAt?: number;
    completedAt?: number;
    error?: string;
    settings?: TRunOptions;
    currentRun?: number;
    totalRuns?: number;
    wins?: number;
    losses?: number;
    profitLoss?: number;
    recoveryAttempts?: number;
};

export type TSignalBotRunner = {
    executions: Map<string, TSignalExecutionState>;
    isExecuting: boolean;
    runSignal: (signal: TSignal, market: string, options?: TRunOptions) => Promise<void>;
    stopExecution: (signalId: string) => void;
    getExecution: (signalId: string) => TSignalExecutionState | undefined;
    isExecuted: (signalId: string) => boolean;
    clearExecution: (signalId: string) => void;
};

export type TRunOptions = {
    stake: number;
    maxRuns: number;
    maxRecovery: number;
    takeProfit: number;
    stopLoss: number;
    martingale: number;
    recoveryBarrier: number;
    duration: number;
};

const SIGNAL_TTL_MS = 5 * 60 * 1000;
const MIN_SAMPLE_SIZE = 20;

const isSignalExpired = (signal: TSignal): boolean => {
    return Date.now() - signal.timestamp > SIGNAL_TTL_MS;
};

const isSignalFresh = (signal: TSignal): boolean => {
    return !isSignalExpired(signal);
};

const isSignalValid = (signal: TSignal): boolean => {
    if (signal.sample_size < MIN_SAMPLE_SIZE) return false;
    if (signal.strength === 'weak' || signal.strength === 'moderate') return false;
    
    if (signal.contract_type === 'DIGITOVER' || signal.contract_type === 'DIGITUNDER') {
        return signal.barrier !== null;
    }
    
    if (signal.contract_type === 'DIGITEVEN' || signal.contract_type === 'DIGITODD') {
        return true;
    }
    
    return false;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

const setNum = (xml: string, id: string, val: number | string): string => {
    const regex = new RegExp(`(id="${id}"[^>]*>\\s*<field name="NUM">)[^<]*`);
    return xml.replace(regex, `$1${val}`);
};

const patchOverUnderXml = (xml: string, signal: TSignal, market: string, options: TRunOptions): string => {
    const isOver = signal.contract_type === 'DIGITOVER';
    const side = isOver ? 0 : 1;
    const barrier = signal.barrier ?? 5;
    const recoveryBarrier = isOver ? options.recoveryBarrier ?? 3 : options.recoveryBarrier ?? 6;
    const stake = round2(options.stake);
    const maxRuns = options.maxRuns;
    const maxRecovery = options.maxRecovery;
    const takeProfit = round2(options.takeProfit);
    const stopLoss = round2(options.stopLoss);
    const martingale = options.martingale;
    const duration = options.duration;

    let x = xml.replace(/(<field name="SYMBOL_LIST">)[^<]*/, `$1${market}`);

    x = setNum(x, 'init_stake_num', stake);
    x = setNum(x, 'init_tp_num', takeProfit);
    x = setNum(x, 'init_sl_num', stopLoss);
    x = setNum(x, 'init_mart_num', martingale);
    x = setNum(x, 'init_side_num', side);
    x = setNum(x, 'init_barrier_num', barrier);
    x = setNum(x, 'init_rec_barrier_num', recoveryBarrier);
    x = setNum(x, 'init_max_rec_num', maxRecovery);
    x = setNum(x, 'init_runs_num', 0);
    x = setNum(x, 'init_max_runs_num', maxRuns);
    x = setNum(x, 'init_mode_num', 0);
    x = setNum(x, 'init_loss_num', 0);
    x = setNum(x, 'init_dur_num', duration);

    x = x.replace(/(<variable id="v_signal_id">)[^<]*/, `$1${signal.timestamp.toString()}`);
    x = x.replace(/(<variable id="v_signal_ts">)[^<]*/, `$1${signal.timestamp}`);
    x = x.replace(/(<variable id="v_market">)[^<]*/, `$1${market}`);

    x = x.replace(/(id="opt_dur_shadow">\\s*<field name="NUM">)[^<]*/, `$1${duration}`);
    x = x.replace(/(id="opt_amt_shadow">\\s*<field name="NUM">)[^<]*/, `$1${stake}`);
    x = x.replace(/(id="opt_pred_shadow">\\s*<field name="NUM">)[^<]*/, `$1${barrier}`);

    if (isOver) {
        x = x.replace(/<field name="PURCHASE_LIST">DIGITUNDER<\/field>/g, '<field name="PURCHASE_LIST">DIGITOVER</field>');
    } else {
        x = x.replace(/<field name="PURCHASE_LIST">DIGITOVER<\/field>/g, '<field name="PURCHASE_LIST">DIGITUNDER</field>');
    }

    return x;
};

const patchEvenOddXml = (xml: string, signal: TSignal, market: string, options: TRunOptions): string => {
    const isEven = signal.contract_type === 'DIGITEVEN';
    const side = isEven ? 0 : 1;
    const stake = round2(options.stake);
    const maxRuns = options.maxRuns;
    const takeProfit = round2(options.takeProfit);
    const stopLoss = round2(options.stopLoss);
    const martingale = options.martingale;
    const duration = options.duration;

    let x = xml.replace(/(<field name="SYMBOL_LIST">)[^<]*/, `$1${market}`);

    x = setNum(x, 'init_stake_num', stake);
    x = setNum(x, 'init_tp_num', takeProfit);
    x = setNum(x, 'init_sl_num', stopLoss);
    x = setNum(x, 'init_mart_num', martingale);
    x = setNum(x, 'init_side_num', side);
    x = setNum(x, 'init_max_runs_num', maxRuns);
    x = setNum(x, 'init_runs_num', 0);
    x = setNum(x, 'init_mode_num', 0);
    x = setNum(x, 'init_loss_num', 0);
    x = setNum(x, 'init_dur_num', duration);

    x = x.replace(/(<variable id="v_signal_id">)[^<]*/, `$1${signal.timestamp.toString()}`);
    x = x.replace(/(<variable id="v_signal_ts">)[^<]*/, `$1${signal.timestamp}`);
    x = x.replace(/(<variable id="v_market">)[^<]*/, `$1${market}`);

    x = x.replace(/(id="opt_dur_shadow">\\s*<field name="NUM">)[^<]*/, `$1${duration}`);
    x = x.replace(/(id="opt_amt_shadow">\\s*<field name="NUM">)[^<]*/, `$1${stake}`);

    if (isEven) {
        x = x.replace(/<field name="PURCHASE_LIST">DIGITODD<\/field>/g, '<field name="PURCHASE_LIST">DIGITEVEN</field>');
    } else {
        x = x.replace(/<field name="PURCHASE_LIST">DIGITEVEN<\/field>/g, '<field name="PURCHASE_LIST">DIGITODD</field>');
    }

    return x;
};

export const useSignalBotRunner = (): TSignalBotRunner => {
    const store = useStore();
    const { client, run_panel } = store ?? {};
    const [executions, setExecutions] = useState<Map<string, TSignalExecutionState>>(new Map());
    const activeRef = useRef<string | null>(null);

    const isExecuting = executions.size > 0 && Array.from(executions.values()).some(e => e.status === 'running');

    const recordExecution = useCallback((signalId: string, state: Partial<TSignalExecutionState>) => {
        setExecutions(prev => {
            const next = new Map(prev);
            next.set(signalId, { ...(next.get(signalId) ?? { signalId, status: 'pending' }), ...state });
            return next;
        });
    }, []);

    const runSignal = useCallback(
        async (signal: TSignal, market: string, options: TRunOptions): Promise<void> => {
            const signalId = String(signal.timestamp);

            if (executions.has(signalId)) {
                throw new Error(`Signal ${signalId} has already been executed.`);
            }

            if (!isSignalFresh(signal)) {
                throw new Error('Signal has expired. Please refresh the analysis.');
            }

            if (!isSignalValid(signal)) {
                throw new Error('Signal is not valid for execution. Insufficient sample or weak strength.');
            }

            if (!client?.is_logged_in) {
                throw new Error('Please log in before running a signal.');
            }

            if (!client.is_virtual) {
                throw new Error('Signal execution is only available on demo accounts.');
            }

            recordExecution(signalId, { 
                status: 'pending', 
                startedAt: Date.now(),
                settings: options,
                currentRun: 0,
                totalRuns: options.maxRuns,
                wins: 0,
                losses: 0,
                profitLoss: 0,
                recoveryAttempts: 0,
            });
            activeRef.current = signalId;

            try {
                const isOverUnder = signal.contract_type === 'DIGITOVER' || signal.contract_type === 'DIGITUNDER';
                const xml = isOverUnder
                    ? patchOverUnderXml(overUnderSignalBotXml as string, signal, market, options)
                    : patchEvenOddXml(evenOddSignalBotXml as string, signal, market, options);

                const workspace = await (async () => {
                    if (!window.location.hash.includes('bot_builder')) {
                        window.location.hash = 'bot_builder';
                    }
                    for (let i = 0; i < 80; i++) {
                        const ws = window.Blockly?.derivWorkspace;
                        if (ws) return ws;
                        await new Promise(resolve => setTimeout(resolve, 125));
                    }
                    throw new Error('The Bot Builder workspace did not open.');
                })();

                await load({
                    block_string: xml,
                    file_name: `Signal ${signal.label} (${market})`,
                    strategy_id: `signal-${signalId}`,
                    workspace,
                    from: 'analysis_tool',
                    drop_event: {},
                    showIncompatibleStrategyDialog: false,
                    show_snackbar: false,
                });
                workspace.strategy_to_load = xml;

                recordExecution(signalId, { status: 'running' });

                await new Promise(resolve => setTimeout(resolve, 350));

                if (run_panel?.onRunButtonClick) {
                    await run_panel.onRunButtonClick();
                } else {
                    throw new Error('Run panel is not available.');
                }

                let started = false;
                for (let i = 0; i < 150; i++) {
                    if (!activeRef.current || activeRef.current !== signalId) break;
                    if (run_panel?.is_running) {
                        started = true;
                        break;
                    }
                    await new Promise(resolve => setTimeout(resolve, 100));
                }

                if (!started) {
                    recordExecution(signalId, { status: 'error', error: 'The bot did not start.' });
                    throw new Error('The bot did not start. Press Run manually once to check for a pop-up.');
                }

                const t0 = Date.now();
                while (activeRef.current === signalId && (run_panel?.is_running || run_panel?.has_open_contract)) {
                    await new Promise(resolve => setTimeout(resolve, 150));
                    if (!activeRef.current || activeRef.current !== signalId) break;
                    if (Date.now() - t0 > 10 * 60 * 1000) {
                        run_panel.stopBot();
                        recordExecution(signalId, { status: 'stopped', error: 'Execution timed out.', completedAt: Date.now() });
                        throw new Error('The bot ran longer than expected and was stopped.');
                    }
                }

                recordExecution(signalId, {
                    status: activeRef.current === signalId ? 'completed' : 'stopped',
                    completedAt: Date.now(),
                });
            } catch (e: any) {
                if (e?.message === 'AUTO_TRADE_STOPPED' || e?.message === 'The bot did not start.') {
                    recordExecution(signalId, { status: 'stopped', error: e?.message || 'Stopped by user.', completedAt: Date.now() });
                } else {
                    recordExecution(signalId, { status: 'error', error: e?.message || 'Something went wrong.', completedAt: Date.now() });
                }
                throw e;
            } finally {
                if (activeRef.current === signalId) {
                    activeRef.current = null;
                }
            }
        },
        [client, run_panel, executions]
    );

    const stopExecution = useCallback((signalId: string) => {
        if (activeRef.current === signalId) {
            activeRef.current = null;
        }
        try {
            if (run_panel?.is_running) {
                run_panel.stopBot();
            }
        } catch {
            /* ignore */
        }
        recordExecution(signalId, { status: 'stopped', completedAt: Date.now() });
    }, [run_panel]);

    const getExecution = useCallback((signalId: string): TSignalExecutionState | undefined => {
        return executions.get(signalId);
    }, [executions]);

    const isExecuted = useCallback((signalId: string): boolean => {
        return executions.has(signalId);
    }, [executions]);

    const clearExecution = useCallback((signalId: string) => {
        setExecutions(prev => {
            const next = new Map(prev);
            next.delete(signalId);
            return next;
        });
    }, []);

    return {
        executions,
        isExecuting,
        runSignal,
        stopExecution,
        getExecution,
        isExecuted,
        clearExecution,
    };
};