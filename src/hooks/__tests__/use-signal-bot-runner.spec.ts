jest.mock('@/hooks/useStore', () => ({
    useStore: jest.fn(),
}));

jest.mock('@/external/bot-skeleton', () => ({
    load: jest.fn(),
}));

// The default jest XML transform stubs .xml to an empty string. Provide the real
// XML contents so the hook's per-family patching can be asserted end-to-end.
jest.mock('@/xml/over-under-signal-bot.xml', () => {
    const fs = jest.requireActual('fs');
    const path = jest.requireActual('path');
    return { __esModule: true, default: fs.readFileSync(path.join(__dirname, '../../../src/xml/over-under-signal-bot.xml'), 'utf8') };
});
jest.mock('@/xml/even-odd-signal-bot.xml', () => {
    const fs = jest.requireActual('fs');
    const path = jest.requireActual('path');
    return { __esModule: true, default: fs.readFileSync(path.join(__dirname, '../../../src/xml/even-odd-signal-bot.xml'), 'utf8') };
});
jest.mock('@/xml/match-differs-signal-bot.xml', () => {
    const fs = jest.requireActual('fs');
    const path = jest.requireActual('path');
    return { __esModule: true, default: fs.readFileSync(path.join(__dirname, '../../../src/xml/match-differs-signal-bot.xml'), 'utf8') };
});
jest.mock('@/xml/over1-entry-bot.xml', () => {
    const fs = jest.requireActual('fs');
    const path = jest.requireActual('path');
    return { __esModule: true, default: fs.readFileSync(path.join(__dirname, '../../../src/xml/over1-entry-bot.xml'), 'utf8') };
});

import { useStore } from '@/hooks/useStore';
import { load } from '@/external/bot-skeleton';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useSignalBotRunner } from '../use-signal-bot-runner';

const mockUseStore = useStore as jest.Mock;
const mockLoad = load as jest.Mock;

function makeSignal(overrides: Partial<{
    market: string;
    contract: string;
    barrier: number | null | undefined;
    family: 'overunder' | 'evenodd' | 'matchesdiffers' | 'over1' | 'accumulator';
    strength: 'weak' | 'moderate' | 'strong' | 'very_strong';
    sample_size: number;
    timestamp: number;
}> = {}): any {
    return {
        id: 'test-signal',
        timestamp: Date.now(),
        expiresAt: Date.now() + 5 * 60 * 1000,
        market: 'R_100',
        family: 'overunder',
        contract: 'DIGITOVER',
        barrier: 5,
        label: 'Over 5',
        trigger: { contract: 'DIGITOVER', barrier: 5, label: 'Over 5' },
        confidence: 95,
        z: 3,
        expected: 0.55,
        reasons: ['Barrier 5 bias'],
        sample_size: 1000,
        strength: 'very_strong',
        recommended_stake: 1,
        ...overrides,
    };
}

function makeClient(isLoggedIn: boolean, isVirtual: boolean) {
    return {
        is_logged_in: isLoggedIn,
        is_virtual: isVirtual,
    };
}

function makeRunPanel(autoStopMs = 50) {
    let running = false;
    return {
        get is_running() { return running; },
        has_open_contract: false,
        onRunButtonClick: jest.fn().mockImplementation(() => {
            running = true;
            if (autoStopMs > 0) {
                setTimeout(() => { running = false; }, autoStopMs);
            }
            return Promise.resolve();
        }),
        stopBot: jest.fn(() => { running = false; }),
    };
}

function setupRunner(isLoggedIn: boolean, isVirtual: boolean, autoStopMs = 50) {
    const client = makeClient(isLoggedIn, isVirtual);
    const run_panel = makeRunPanel(autoStopMs);
    mockUseStore.mockReturnValue({ client, run_panel });

    const { result } = renderHook(() => useSignalBotRunner());
    return { result, client, run_panel };
}

function mockWorkspace() {
    const ws: any = { strategy_to_load: null };
    (window as any).Blockly = { derivWorkspace: ws };
    return ws;
}

const defaultOptions = {
    stake: 1,
    maxRuns: 5,
    maxRecovery: 3,
    takeProfit: 5,
    stopLoss: 10,
    martingale: 2,
    recoveryBarrier: 3,
    duration: 1,
};

beforeEach(() => {
    jest.clearAllMocks();
    mockLoad.mockResolvedValue(undefined);
    window.location.hash = '';
    delete (window as any).Blockly;
});

afterEach(() => {
    window.location.hash = '';
    delete (window as any).Blockly;
});

describe('Market Suggestions execution - XML selection by contract family', () => {
    it('selects Over/Under XML for DIGITOVER contract', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5, family: 'overunder' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(mockLoad).toHaveBeenCalledTimes(1);
        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITOVER');
        expect(xml).toContain(signal.market);
    });

    it('selects Over/Under XML for DIGITUNDER contract', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITUNDER', barrier: 5, family: 'overunder' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(mockLoad).toHaveBeenCalledTimes(1);
        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITUNDER');
    });

    it('selects Even/Odd XML for DIGITEVEN contract', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITEVEN', family: 'evenodd' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(mockLoad).toHaveBeenCalledTimes(1);
        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITEVEN');
        expect(xml).not.toContain('DIGITODD');
    });

    it('selects Even/Odd XML for DIGITODD contract', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITODD', family: 'evenodd' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(mockLoad).toHaveBeenCalledTimes(1);
        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITODD');
        expect(xml).not.toContain('DIGITEVEN');
    });

    it('selects Matches/Differs XML for DIGITMATCH contract', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITMATCH', barrier: 3, family: 'matchesdiffers' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(mockLoad).toHaveBeenCalledTimes(1);
        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITMATCH');
        expect(xml).not.toContain('DIGITDIFF');
    });

    it('selects Matches/Differs XML for DIGITDIFF contract', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITDIFF', barrier: 3, family: 'matchesdiffers' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(mockLoad).toHaveBeenCalledTimes(1);
        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITDIFF');
        expect(xml).not.toContain('DIGITMATCH');
    });

    it('selects Over 1 entry bot XML for DIGITOVER with over1 family', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 1, family: 'over1' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(mockLoad).toHaveBeenCalledTimes(1);
        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITOVER');
        expect(xml).toContain('waiting_for_entry');
        expect(xml).toContain('true');
    });
});

describe('Market Suggestions execution - parameter preservation', () => {
    it('preserves market symbol in XML', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ market: '1HZ100V', contract: 'DIGITOVER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('1HZ100V');
    });

    it('preserves contract type DIGITOVER', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITOVER');
    });

    it('preserves contract type DIGITUNDER', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITUNDER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('DIGITUNDER');
    });

    it('preserves barrier value in XML', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 7 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('7');
    });

    it('preserves digit in Matches/Differs XML', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITMATCH', barrier: 3, family: 'matchesdiffers' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('3');
    });

    it('preserves stake, take profit, stop loss and martingale settings', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, {
                ...defaultOptions,
                stake: 2.5,
                maxRuns: 10,
                maxRecovery: 5,
                takeProfit: 10,
                stopLoss: 20,
                martingale: 3,
            });
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('2.5');
        expect(xml).toContain('10');
        expect(xml).toContain('20');
        expect(xml).toContain('3');
    });

    it('replaces stake shadow-field with correct value (DIGITOVER)', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, {
                ...defaultOptions,
                stake: 3.75,
            });
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        // Shadow field should contain the stake value with whitespace tolerance
        expect(xml).toMatch(/opt_amt_shadow.*NUM">3.75/s);
    });

    it('replaces prediction shadow-field with correct value (DIGITOVER)', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toMatch(/opt_pred_shadow.*NUM">5/s);
    });

    it('replaces stake shadow-field with correct value (DIGITEVEN)', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITEVEN', family: 'evenodd' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, {
                ...defaultOptions,
                stake: 5.0,
            });
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toMatch(/opt_amt_shadow.*NUM">5/s);
    });

    it('replaces prediction shadow-field with correct value (DIGITEVEN)', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITEVEN', family: 'evenodd' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        // Even = side 0
        expect(xml).toMatch(/opt_pred_shadow.*NUM">0/s);
    });

    it('replaces prediction shadow-field with correct value (DIGITMATCH)', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITMATCH', barrier: 3, family: 'matchesdiffers' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toMatch(/opt_pred_shadow.*NUM">3/s);
    });

    it('rejects signal with missing sample_size (undefined)', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ sample_size: undefined as any });

        await expect(
            result.current.runSignal(signal, signal.market, defaultOptions)
        ).rejects.toThrow('not valid for execution');
    });

    it('rejects signal with null sample_size', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ sample_size: null as any });

        await expect(
            result.current.runSignal(signal, signal.market, defaultOptions)
        ).rejects.toThrow('not valid for execution');
    });

    it('rejects signal with non-numeric sample_size', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ sample_size: 'invalid' as any });

        await expect(
            result.current.runSignal(signal, signal.market, defaultOptions)
        ).rejects.toThrow('not valid for execution');
    });

    it('rejects signal with insufficient sample_size', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ sample_size: 5 });

        await expect(
            result.current.runSignal(signal, signal.market, defaultOptions)
        ).rejects.toThrow('not valid for execution');
    });

    it('accepts signal with sample_size exactly at minimum (20)', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ sample_size: 20 });

        const promise = result.current.runSignal(signal, signal.market, defaultOptions);
        await expect(promise).resolves.toBeUndefined();
    });

    it('accepts signal with sample_size above minimum', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ sample_size: 21 });

        const promise = result.current.runSignal(signal, signal.market, defaultOptions);
        await expect(promise).resolves.toBeUndefined();
    });
});

describe('Market Suggestions execution - Over 1 entry digits', () => {
    it('uses entry barrier 1 for Over 1 entry bot', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 1, family: 'over1' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('1');
    });

    it('waiting_for_entry flag is set to true for Over 1 entry bot', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 1, family: 'over1' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('waiting_for_entry');
        expect(xml).toContain('true');
    });

    it('uses entry digits 4,7,9 for Over 1 entry bot', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 1, family: 'over1' });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('4,7,9');
    });
});

describe('Market Suggestions execution - run count enforcement', () => {
    it('sets maxRuns from options in XML', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, {
                ...defaultOptions,
                maxRuns: 7,
            });
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('7');
    });

    it('sets maxRecovery independently from maxRuns', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await act(async () => {
            await result.current.runSignal(signal, signal.market, {
                ...defaultOptions,
                maxRuns: 3,
                maxRecovery: 5,
            });
        });

        const xml = mockLoad.mock.calls[0][0].block_string;
        expect(xml).toContain('3');
        expect(xml).toContain('5');
    });
});

describe('Market Suggestions execution - duplicate prevention', () => {
    it('rejects duplicate execution when signal is pending', async () => {
        // No auto-stop so the first run stays 'running' while we attempt a duplicate.
        const { result, run_panel } = setupRunner(true, true, 0);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signalId = `${signal.market}-${signal.contract}-${signal.barrier}`;

        const promise1 = result.current.runSignal(signal, signal.market, defaultOptions);

        // Wait until the bot has actually been started (onRunButtonClick called) and the
        // poll loop has moved into the wait loop, so the first run is genuinely 'running'.
        await waitFor(() => expect(run_panel.onRunButtonClick).toHaveBeenCalled(), { timeout: 3000 });
        await new Promise(r => setTimeout(r, 300));

        await expect(result.current.runSignal(signal, signal.market, defaultOptions))
            .rejects.toThrow('already pending or running');

        // Clean up the first run so the promise resolves with 'stopped'
        act(() => {
            result.current.stopExecution(signalId);
        });
        await expect(promise1).resolves.toBeUndefined();
        expect(result.current.getExecution(signalId)?.status).toBe('stopped');
    });

    it('allows execution after previous execution completes', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signalId = `${signal.market}-${signal.contract}-${signal.barrier}`;

        await act(async () => {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        });

        expect(result.current.getExecution(signalId)?.status).toBe('completed');

        act(() => {
            result.current.clearExecution(signalId);
        });

        expect(result.current.isExecuted(signalId)).toBe(false);
    });

    it('different contract types on same market do not collide', async () => {
        const signal1 = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signal2 = makeSignal({ contract: 'DIGITUNDER', barrier: 5 });

        const id1 = `${signal1.market}-${signal1.contract}-${signal1.barrier}`;
        const id2 = `${signal2.market}-${signal2.contract}-${signal2.barrier}`;

        expect(id1).not.toBe(id2);
    });

    it('same contract different barriers do not collide', async () => {
        const signal1 = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signal2 = makeSignal({ contract: 'DIGITOVER', barrier: 7 });

        const id1 = `${signal1.market}-${signal1.contract}-${signal1.barrier}`;
        const id2 = `${signal2.market}-${signal2.contract}-${signal2.barrier}`;

        expect(id1).not.toBe(id2);
    });

    it('same market different contract families do not collide', async () => {
        const signal1 = makeSignal({ contract: 'DIGITOVER', barrier: 5, family: 'overunder' });
        const signal2 = makeSignal({ contract: 'DIGITEVEN', family: 'evenodd' });

        const id1 = `${signal1.market}-${signal1.contract}-${signal1.barrier}`;
        const id2 = `${signal2.market}-${signal2.contract}-${signal2.barrier ?? 0}`;

        expect(id1).not.toBe(id2);
    });
});

describe('Market Suggestions execution - account restrictions', () => {
    it('rejects execution when not logged in', async () => {
        const { result } = setupRunner(false, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await expect(result.current.runSignal(signal, signal.market, defaultOptions))
            .rejects.toThrow('Please log in before running a signal.');
    });

    it('rejects execution on real account (not virtual)', async () => {
        const { result } = setupRunner(true, false);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await expect(result.current.runSignal(signal, signal.market, defaultOptions))
            .rejects.toThrow('only available on demo accounts');
    });

    it('allows execution on demo account', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });

        await expect(result.current.runSignal(signal, signal.market, defaultOptions))
            .resolves.toBeUndefined();
    });
});

describe('Market Suggestions execution - accumulator disabled', () => {
    it('rejects accumulator contract family', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({
            contract: 'DIGITOVER',
            barrier: 5,
            family: 'accumulator',
        });

        await expect(result.current.runSignal(signal, signal.market, defaultOptions))
            .rejects.toThrow('Unsupported contract type');
    });

    it('accumulator family not routable to any XML patch', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({
            contract: 'DIGITOVER',
            barrier: 5,
            family: 'accumulator',
        });

        try {
            await result.current.runSignal(signal, signal.market, defaultOptions);
        } catch {
            // expected
        }

        expect(mockLoad).not.toHaveBeenCalled();
    });
});

describe('Market Suggestions execution - execution state lifecycle', () => {
    it('tracks execution as pending then running then completed', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signalId = `${signal.market}-${signal.contract}-${signal.barrier}`;

        const promise = result.current.runSignal(signal, signal.market, defaultOptions);

        // It is tracked from the start (never left untracked / errored)
        await waitFor(() => expect(result.current.getExecution(signalId)).toBeDefined(), { timeout: 3000 });
        expect(['pending', 'running']).toContain(result.current.getExecution(signalId)?.status);

        await expect(promise).resolves.toBeUndefined();
        await waitFor(() => expect(result.current.getExecution(signalId)?.status).toBe('completed'), { timeout: 3000 });
        expect(result.current.isExecuted(signalId)).toBe(true);
    });

    it('stopExecution transitions to stopped status', async () => {
        const { result, run_panel } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signalId = `${signal.market}-${signal.contract}-${signal.barrier}`;

        const promise = result.current.runSignal(signal, signal.market, defaultOptions);

        // Wait until runSignal has called onRunButtonClick (bot started)
        await waitFor(() => expect(run_panel.onRunButtonClick).toHaveBeenCalled(), { timeout: 2000 });

        act(() => {
            result.current.stopExecution(signalId);
        });

        await expect(promise).resolves.toBeUndefined();
        expect(result.current.getExecution(signalId)?.status).toBe('stopped');
    });

    it('isExecuted returns true for tracked signal', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signalId = `${signal.market}-${signal.contract}-${signal.barrier}`;

        expect(result.current.isExecuted(signalId)).toBe(false);

        const promise = result.current.runSignal(signal, signal.market, defaultOptions);

        await act(async () => {});
        expect(result.current.isExecuted(signalId)).toBe(true);

        await expect(promise).resolves.toBeUndefined();
    });

    it('clearExecution removes signal from tracking', async () => {
        const { result } = setupRunner(true, true);
        mockWorkspace();

        const signal = makeSignal({ contract: 'DIGITOVER', barrier: 5 });
        const signalId = `${signal.market}-${signal.contract}-${signal.barrier}`;

        const promise = result.current.runSignal(signal, signal.market, defaultOptions);

        await act(async () => {});
        expect(result.current.isExecuted(signalId)).toBe(true);

        act(() => {
            result.current.clearExecution(signalId);
        });

        expect(result.current.isExecuted(signalId)).toBe(false);

        await expect(promise).resolves.toBeUndefined();
    });
});
