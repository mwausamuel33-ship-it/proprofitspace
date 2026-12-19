// @ts-nocheck — vendored bot code with known upstream type gaps; see AGENTS.md
/* [AI] - Analytics removed - utility functions moved to @/utils/account-helpers */
import { getAccountId, getAccountType, isDemoAccount, removeUrlParameter } from '@/utils/account-helpers';
/* [/AI] */
import CommonStore from '@/stores/common-store';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { TAuthData } from '@/types/api-types';
import { clearAuthData } from '@/utils/auth-utils';
import { handleBackendError, isBackendError } from '@/utils/error-handler';
import { getAuthInfo } from '@/external/deriv-core';
import { activeSymbolsProcessorService } from '../../../../services/active-symbols-processor.service';
import { tokenRefreshService } from '../../../../services/token-refresh.service';
import { logWebSocket, logSession } from '@/utils/auth-logger';
import { observer as globalObserver } from '../../utils/observer';
import { doUntilDone, socket_state } from '../tradeEngine/utils/helpers';
import {
    CONNECTION_STATUS,
    setAccountList,
    setAuthData,
    setConnectionStatus,
    setIsAuthorized,
    setIsAuthorizing,
} from './observables/connection-status-stream';
import ApiHelpers from './api-helpers';
import { generateDerivApiInstance } from './appId';
import chart_api from './chart-api';

type CurrentSubscription = {
    id: string;
    unsubscribe: () => void;
};

type SubscriptionPromise = Promise<{
    subscription: CurrentSubscription;
}>;

type TApiBaseApi = {
    connection: {
        readyState: keyof typeof socket_state;
        addEventListener: (event: string, callback: () => void) => void;
        removeEventListener: (event: string, callback: () => void) => void;
    };
    send: (data: unknown) => void;
    disconnect: () => void;
    authorize: (token: string) => Promise<{ authorize: TAuthData; error: unknown }>;

    onMessage: () => {
        subscribe: (callback: (message: unknown) => void) => {
            unsubscribe: () => void;
        };
    };
} & ReturnType<typeof generateDerivApiInstance>;

class APIBase {
    api: TApiBaseApi | null = null;
    token: string = '';
    account_id: string = '';
    pip_sizes = {};
    account_info = {};
    is_running = false;
    subscriptions: CurrentSubscription[] = [];
    time_interval: ReturnType<typeof setInterval> | null = null;
    has_active_symbols = false;
    is_stopping = false;
    active_symbols: any[] = [];
    current_auth_subscriptions: SubscriptionPromise[] = [];
    is_authorized = false;
    active_symbols_promise: Promise<any[] | undefined> | null = null;
    common_store: CommonStore | undefined;
    reconnection_attempts: number = 0;
    is_reconnecting = false;
    private _authorizingLock = false;
    private _lockOwnerApi: typeof api_base.api | null = null;
    private _authorizationGeneration = 0;

    // Constants for timeouts - extracted magic numbers for better maintainability
    private readonly ACTIVE_SYMBOLS_TIMEOUT_MS = 10000; // 10 seconds
    private readonly ENRICHMENT_TIMEOUT_MS = 10000; // 10 seconds
    private readonly MAX_RECONNECTION_ATTEMPTS = 5; // Maximum number of reconnection attempts before session reset
    private readonly RECONNECT_BASE_DELAY_MS = 1000; // Base delay for exponential backoff
    private readonly RECONNECT_MAX_DELAY_MS = 30000; // Max delay for exponential backoff

    unsubscribeAllSubscriptions = () => {
        this.current_auth_subscriptions?.forEach(subscription_promise => {
            subscription_promise.then(({ subscription }) => {
                if (subscription?.id) {
                    this.api?.send({
                        forget: subscription.id,
                    });
                }
            });
        });
        this.current_auth_subscriptions = [];
    };

    onsocketopen() {
        setConnectionStatus(CONNECTION_STATUS.OPENED);
        logWebSocket.connected();

        // Reset reconnection attempts on successful connection
        this.reconnection_attempts = 0;
        this.is_reconnecting = false;

        const currentClientStore = globalObserver.getState('client.store');
        if (currentClientStore) {
            currentClientStore.setIsAccountRegenerating(false);
        }

        // Start proactive token refresh validation
        tokenRefreshService.startValidation();

        this.handleTokenExchangeIfNeeded();
    }

    private async handleTokenExchangeIfNeeded() {
        const urlParams = new URLSearchParams(window.location.search);
        const account_id = urlParams.get('account_id');
        const accountType = urlParams.get('account_type');

        if (account_id) {
            localStorage.setItem('active_loginid', account_id);
            // Remove account_id from URL after storing
            removeUrlParameter('account_id');
        }
        if (accountType) {
            localStorage.setItem('account_type', accountType);
            // Remove account_type from URL after storing
            removeUrlParameter('account_type');
        }

        // Check if we have an account_id from URL or localStorage
        let activeAccountId: string | null = getAccountId();

        // If no account_id in localStorage, check sessionStorage for accounts
        if (!activeAccountId) {
            try {
                const storedAccounts = sessionStorage.getItem('deriv_accounts');
                if (storedAccounts) {
                    const accounts = JSON.parse(storedAccounts);
                    if (accounts && accounts.length > 0 && accounts[0].account_id) {
                        // Use the first account as default
                        const accountId = accounts[0].account_id as string;
                        activeAccountId = accountId;
                        localStorage.setItem('active_loginid', accountId);

                        // Set account type based on account_id prefix
                        const isDemo = accountId.startsWith('VRT') || accountId.startsWith('VRTC');
                        localStorage.setItem('account_type', isDemo ? 'demo' : 'real');
                    }
                }
            } catch (error) {
                console.error('[APIBase] Error reading accounts from sessionStorage:', error);
            }
        }

        // Now proceed with normal authorization if we have an account_id
        if (activeAccountId) {
            setIsAuthorizing(true);
            await this.authorizeAndSubscribe();
        }
    }

    onsocketclose() {
        setConnectionStatus(CONNECTION_STATUS.CLOSED);
        logWebSocket.disconnected();
        tokenRefreshService.stopValidation();
        // Invalidate any pending authorization attempt on this socket so it
        // cannot mutate authentication state after the socket closes.
        this._authorizationGeneration += 1;
        // Reset the lock so a new socket created by init(true) is not blocked
        // by a stale lock. Lock ownership is per-attempt; a new socket will
        // set its own owner when it acquires the lock.
        this._authorizingLock = false;
        this.reconnectIfNotConnected();
    }

    private _initPromise: Promise<void> | null = null;
    private _initQueued = false;
    private _socketAccountId = '';
    private _socketCleanup: (() => void) | null = null;

    private _detachSocketListeners() {
        this._socketCleanup?.();
        this._socketCleanup = null;
    }

    private _attachSocketListeners(api: any) {
        const conn = api?.connection;
        if (!conn) return;
        // Ignore events from any socket that is no longer the current one.
        const onOpen = () => {
            if (this.api === api) this.onsocketopen();
        };
        const onClose = (e?: any) => {
            // eslint-disable-next-line no-console
            console.warn('[APIBase] socket close', { code: e?.code, reason: e?.reason, wasClean: e?.wasClean, current: this.api === api });
            if (this.api === api) this.onsocketclose();
        };
        conn.addEventListener('open', onOpen);
        conn.addEventListener('close', onClose);
        // The socket may already be open (or closed) by the time we attach, in which
        // case the event will never fire. Sync state from readyState instead.
        // eslint-disable-next-line no-console
        console.warn('[APIBase] listeners attached, readyState =', conn.readyState);
        if (conn.readyState === 1) {
            queueMicrotask(() => {
                if (this.api === api) this.onsocketopen();
            });
        } else if (conn.readyState === 3) {
            queueMicrotask(() => {
                if (this.api === api) this.onsocketclose();
            });
        }
        this._socketCleanup = () => {
            conn.removeEventListener('open', onOpen);
            conn.removeEventListener('close', onClose);
        };
    }

    // Only one init at a time. Callers arriving mid-init share the in-flight promise;
    // if the account changed meanwhile, one follow-up forced init runs afterwards.
    async init(force_create_connection = false): Promise<void> {
        if (this._initPromise) {
            this._initQueued = this._initQueued || force_create_connection;
            return this._initPromise;
        }
        const startedAccount = getAccountId();
        this._initPromise = this._doInit(force_create_connection).finally(() => {
            this._initPromise = null;
        });
        await this._initPromise;
        if (this._initQueued) {
            this._initQueued = false;
            if (getAccountId() !== startedAccount) await this.init(true);
        }
    }

    private async _doInit(force_create_connection = false) {
        this.toggleRunButton(true);

        if (this.api) {
            this.unsubscribeAllSubscriptions();
        }

        // Reset reconnection attempts counter on successful connection initialization
        if (!force_create_connection) {
            this.reconnection_attempts = 0;
        }

        // A forced init is only needed on account switch or after a drop. If the current
        // socket is already OPEN for this account, keep it (each rebuild burns a single-use OTP).
        const sameAccountOpen =
            this.api?.connection?.readyState === 1 && this._socketAccountId === (getAccountId() || '');
        if (!this.api || this.api?.connection.readyState !== 1 || (force_create_connection && !sameAccountOpen)) {
            if (this.api?.connection) {
                this._detachSocketListeners();
                ApiHelpers.disposeInstance();
                setConnectionStatus(CONNECTION_STATUS.CLOSED);
                this.api.disconnect();
            }

            this.api = await generateDerivApiInstance();

            this._attachSocketListeners(this.api);
            this._socketAccountId = getAccountId() || '';

            // Store the current account ID used for this WebSocket connection
            // This will be used to check if we need to regenerate the connection when the tab becomes active
            const currentClientStore = globalObserver.getState('client.store');
            if (currentClientStore) {
                const active_login_id = getAccountId();
                if (active_login_id) {
                    currentClientStore.setWebSocketLoginId(active_login_id);
                }
            }
        }

        const hasAccountID = getAccountId();

        if (!this.has_active_symbols && !hasAccountID) {
            this.active_symbols_promise = this.getActiveSymbols().then(() => undefined);
        }

        this.initEventListeners();

        if (this.time_interval) clearInterval(this.time_interval);
        this.time_interval = null;

        chart_api.init(force_create_connection);
    }

    getConnectionStatus() {
        if (this.api?.connection) {
            const ready_state = this.api.connection.readyState;
            return socket_state[ready_state as keyof typeof socket_state] || 'Unknown';
        }
        return 'Socket not initialized';
    }

    terminate() {
        // eslint-disable-next-line no-console
        if (this.api) this.api.disconnect();
    }

    private eventListenersInitialized = false;

    initEventListeners() {
        if (this.eventListenersInitialized) return;
        if (window) {
            window.addEventListener('online', this.reconnectIfNotConnected);
            window.addEventListener('focus', this.reconnectIfNotConnected);
            this.eventListenersInitialized = true;
        }
    }

    async createNewInstance(account_id: string) {
        if (this.account_id !== account_id) {
            await this.init();
        }
    }

    reconnectIfNotConnected = () => {
        if (this.is_reconnecting || this._initPromise) return;

        const readyState = this.api?.connection?.readyState;
        // Only reconnect if fully closed (3). CLOSING (2) is transient.
        if (!readyState || readyState !== 3) return;

        // Don't increment attempts if we're already at max - just reset
        if (this.reconnection_attempts >= this.MAX_RECONNECTION_ATTEMPTS) {
            this.reconnection_attempts = 0;
            this.is_reconnecting = false;
            logWebSocket.reconnectFailed(this.MAX_RECONNECTION_ATTEMPTS);
            logSession.expired();

            // Properly handle logout through the API
            setIsAuthorized(false);
            setAccountList([]);
            setAuthData(null);

            // Clear necessary storage items
            localStorage.removeItem('active_loginid');
            localStorage.removeItem('account_type');
            localStorage.removeItem('accountsList');
            localStorage.removeItem('clientAccounts');
            return;
        }

        this.reconnection_attempts += 1;
        logWebSocket.reconnecting(this.reconnection_attempts);

        // Exponential backoff with jitter
        const delay = Math.min(
            this.RECONNECT_BASE_DELAY_MS * Math.pow(2, this.reconnection_attempts - 1) + Math.random() * 500,
            this.RECONNECT_MAX_DELAY_MS
        );

        this.is_reconnecting = true;
        setTimeout(() => {
            this.is_reconnecting = false;
            // Only reconnect if still closed
            if (!this._initPromise && this.api?.connection?.readyState === 3) {
                this.init(true);
            }
        }, delay);
    };

    async authorizeAndSubscribe() {
        if (!this.api) return;
        // Prevent duplicate authorization requests for the same active socket/session.
        // A lock held by a stale (replaced) API instance does not block a new instance.
        // Check lock BEFORE incrementing generation so deduped calls do not invalidate
        // an in-flight attempt on the same socket.
        if (this._authorizingLock && this._lockOwnerApi === this.api) return;

        // Capture the current API instance and attempt generation at entry.
        // Every async boundary re-validates that this instance and attempt
        // are still current, preventing a stale socket's balance() response
        // from overwriting a newer socket's authorization state.
        const api = this.api;
        const attemptId = ++this._authorizationGeneration;

        this.account_id = getAccountId() || '';
        this._authorizingLock = true;
        this._lockOwnerApi = api;
        setIsAuthorizing(true);

        try {
            // Wait for WebSocket to be open before authorizing
            const readyState = api?.connection?.readyState;
            if (readyState !== WebSocket.OPEN) {
                await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => {
                        reject(new Error('WebSocket connection timeout during authorization'));
                    }, 10000);

                    const onOpen = () => {
                        clearTimeout(timeout);
                        api?.connection.removeEventListener('open', onOpen);
                        resolve(undefined);
                    };

                    api?.connection.addEventListener('open', onOpen);
                });
            }

            // Verify API instance and attempt are still current before calling balance()
            if (this.api !== api || this._authorizationGeneration !== attemptId) return;

            // Try balance first — an OTP-authenticated WebSocket URL may already
            // authorize the socket. Only fall back to explicit authorization when
            // balance indicates the socket is not yet authorized.
            let { balance, error } = await api.balance();

            // Verify API instance and attempt are still current after async boundary.
            if (this.api !== api || this._authorizationGeneration !== attemptId) return;

            // If balance failed with an auth error, fall back to explicit
            // authorization using the stored OAuth access token. Do not blindly
            // call authorize() twice — only attempt it when balance shows the
            // socket is not yet authorized.
            if (error && (error?.code === 'InvalidToken' || error?.code === 'AuthorizationRequired')) {
                const authInfo = getAuthInfo();
                if (authInfo?.access_token) {
                    const authResult = await api.authorize({ authorize: authInfo.access_token });
                    // Verify API instance and attempt are still current after async boundary.
                    if (this.api !== api || this._authorizationGeneration !== attemptId) return;

                    if (authResult?.error) {
                        throw authResult.error;
                    }

                    // Retry balance after successful authorization.
                    const retryResult = await api.balance();
                    balance = retryResult.balance;
                    error = retryResult.error;

                    // Verify API instance and attempt are still current after async boundary.
                    if (this.api !== api || this._authorizationGeneration !== attemptId) return;
                }
            }

            if (error) {
                const errorMessage = isBackendError(error)
                    ? handleBackendError(error)
                    : error.message || 'Authorization failed';

                // Authorization error
                console.error('Authorization error:', errorMessage);

                setIsAuthorizing(false);
                return { ...error, localizedMessage: errorMessage };
            }

            this.account_info = {
                balance: balance?.balance,
                currency: balance?.currency,
                loginid: balance?.loginid,
            };
            this.token = balance?.loginid;

            const account_type = getAccountType(balance?.loginid);
            const currentAccount = balance?.loginid
                ? {
                      balance: balance.balance,
                      currency: balance.currency || 'USD',
                      is_virtual: account_type === 'real' ? 0 : 1,
                      loginid: balance.loginid,
                  }
                : null;

            // Build full account list from sessionStorage (populated during OAuth flow)
            // Falls back to just the current account if sessionStorage has no data
            const storedAccounts = DerivWSAccountsService.getStoredAccounts();
            const accountList =
                storedAccounts && storedAccounts.length > 0
                    ? storedAccounts
                          .filter(a => !a.status || a.status === 'active')
                          .map(a => ({
                              balance: parseFloat(a.balance) || 0,
                              currency: a.currency || 'USD',
                              is_virtual: a.account_type === 'demo' ? 1 : 0,
                              loginid: a.account_id,
                          }))
                    : currentAccount
                      ? [currentAccount]
                      : [];

            setAccountList(accountList); // Observable stream
            setAuthData({
                balance: balance?.balance,
                currency: balance?.currency,
                loginid: balance?.loginid,
                is_virtual: account_type === 'real' ? 0 : 1,
                account_list: accountList,
            });

            // // Set account_type in localStorage based on loginid prefix using centralized utility
            const loginid = balance?.loginid || '';
            const isDemo = isDemoAccount(loginid);

            if (isDemo) {
                localStorage.setItem('account_type', 'demo');
            } else {
                localStorage.setItem('account_type', 'real');
            }

            globalObserver.emit('api.authorize', {
                account_list: accountList,
                current_account: {
                    loginid: balance?.loginid,
                    currency: balance?.currency || 'USD',
                    is_virtual: account_type === 'real' ? 0 : 1,
                    balance: typeof balance?.balance === 'number' ? balance.balance : undefined,
                },
            });

            // Update the WebSocket login ID in the client store
            const currentClientStore = globalObserver.getState('client.store');
            if (currentClientStore && balance?.loginid) {
                currentClientStore.setWebSocketLoginId(balance.loginid);
            }

            setIsAuthorized(true);
            this.is_authorized = true;
            localStorage.setItem('client_account_details', JSON.stringify(accountList));
            localStorage.setItem('client.country', balance?.country);

            if (balance?.loginid) {
                localStorage.setItem('active_loginid', balance.loginid);
            }

            if (this.has_active_symbols) {
                this.toggleRunButton(false);
            } else {
                this.active_symbols_promise = this.getActiveSymbols();
            }
            this.subscribe();
        } catch (e) {
            // Only clear auth state if this attempt is still current.
            // A stale attempt must not clear a newer session's credentials.
            if (this.api === api && this._authorizationGeneration === attemptId) {
                this.is_authorized = false;
                clearAuthData();
                setIsAuthorized(false);
            }
            globalObserver.emit('Error', e);
        } finally {
            // Only release the lock if this attempt still owns it.
            // A stale attempt cannot release a newer attempt's lock.
            if (this._authorizationGeneration === attemptId && this._lockOwnerApi === api) {
                this._authorizingLock = false;
                this._lockOwnerApi = null;
                setIsAuthorizing(false);
            }
        }
    }

    async subscribe() {
        // Clear existing subscriptions before re-subscribing to avoid duplicates
        this.unsubscribeAllSubscriptions();

        const subscribeToStream = (streamName: string) => {
            return doUntilDone(
                () => {
                    const subscription = this.api?.send({
                        [streamName]: 1,
                        subscribe: 1,
                    });

                    if (subscription) {
                        this.current_auth_subscriptions.push(subscription);
                    }
                    return subscription;
                },
                [],
                this
            );
        };

        const streamsToSubscribe = ['balance', 'transaction', 'proposal_open_contract'];

        await Promise.all(streamsToSubscribe.map(subscribeToStream));
    }

    getActiveSymbols = async () => {
        if (!this.api) {
            throw new Error('API connection not available for fetching active symbols');
        }

        try {
            // Add timeout to prevent hanging
            const timeout = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('Active symbols fetch timeout')), this.ACTIVE_SYMBOLS_TIMEOUT_MS)
            );

            const activeSymbolsPromise = doUntilDone(() => this.api?.send({ active_symbols: 'brief' }), [], this);

            const apiResult = await Promise.race([activeSymbolsPromise, timeout]);

            const { active_symbols = [], error = {} } = apiResult as any;

            if (error && Object.keys(error).length > 0) {
                throw new Error(`Active symbols API error: ${error.message || 'Unknown error'}`);
            }

            if (!active_symbols.length) {
                throw new Error('No active symbols received from API');
            }

            this.has_active_symbols = true;

            // Process active symbols using the dedicated service with fallback
            try {
                const enrichmentTimeout = new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error('Enrichment timeout')), this.ENRICHMENT_TIMEOUT_MS)
                );

                const enrichmentPromise = activeSymbolsProcessorService.processActiveSymbols(active_symbols);
                const processedResult = await Promise.race([enrichmentPromise, enrichmentTimeout]);

                this.active_symbols = processedResult.enrichedSymbols;
                this.pip_sizes = processedResult.pipSizes;
            } catch (enrichmentError) {
                console.warn('Symbol enrichment failed, using raw symbols:', enrichmentError);
                // Fallback to raw symbols if enrichment fails
                this.active_symbols = active_symbols;
                this.pip_sizes = {};
            }

            this.toggleRunButton(false);
            return this.active_symbols;
        } catch (error) {
            console.error('Failed to fetch and process active symbols:', error);
            throw error;
        }
    };

    toggleRunButton = (toggle: boolean) => {
        const run_button = document.querySelector('#db-animation__run-button');
        if (!run_button) return;
        (run_button as HTMLButtonElement).disabled = toggle;
    };

    setIsRunning(toggle = false) {
        this.is_running = toggle;
    }

    pushSubscription(subscription: CurrentSubscription) {
        this.subscriptions.push(subscription);
    }

    clearSubscriptions() {
        this.subscriptions.forEach(s => s.unsubscribe());
        this.subscriptions = [];

        // Resetting timeout resolvers
        const global_timeouts = globalObserver.getState('global_timeouts') ?? [];

        global_timeouts.forEach((_: unknown, i: number) => {
            clearTimeout(i);
        });
    }
}

export const api_base = new APIBase();
