import { useCallback, useEffect, useMemo, useRef } from 'react';
import Cookies from 'js-cookie';
import { observer } from 'mobx-react-lite';
import { toMoment } from '@/components/shared';
import { FORM_ERROR_MESSAGES } from '@/components/shared/constants/form-error-messages';
import { initFormErrorMessages } from '@/components/shared/utils/validation/declarative-validation-rules';
import { api_base } from '@/external/bot-skeleton';
import { useApiBase } from '@/hooks/useApiBase';
import { useLogout } from '@/hooks/useLogout';
import { useStore } from '@/hooks/useStore';
import { TSocketResponseData } from '@/types/api-types';
import { ErrorLogger } from '@/utils/error-logger';
import { clearInvalidTokenParams } from '@/utils/url-utils';
import { tokenRefreshService } from '@/services/token-refresh.service';
import { useTranslations } from '@deriv-com/translations';

type TClientInformation = {
    loginid?: string;
    email?: string;
    currency?: string;
    residence?: string | null;
    first_name?: string;
    last_name?: string;
    preferred_language?: string | null;
    user_id?: number | string;
};
const CoreStoreProvider: React.FC<{ children: React.ReactNode }> = observer(({ children }) => {
    const currentDomain = useMemo(() => '.' + window.location.hostname.split('.').slice(-2).join('.'), []);
    const { isAuthorizing, isAuthorized, connectionStatus, accountList, activeLoginid } = useApiBase();

    const appInitialization = useRef(false);
    const accountInitialization = useRef(false);
    const timeInterval = useRef<NodeJS.Timeout | null>(null);
    const msg_listener = useRef<{ unsubscribe: () => void } | null>(null);
    const currentApiRef = useRef<typeof api_base.api | null>(null);
    const authRecoveryInProgress = useRef(false);
    const { client, common } = useStore() ?? {};

    const { currentLang } = useTranslations();

    useLogout();

    const activeAccount = useMemo(
        () => accountList?.find(account => account.loginid === activeLoginid),
        [activeLoginid, accountList]
    );

    useEffect(() => {
        if (client && activeAccount && isAuthorized) {
            client?.setLoginId(activeLoginid);
            client?.setAccountList(accountList);
            client?.setIsLoggedIn(true);
        } else if (client && !isAuthorized) {
            // Ensure client shows as not logged in until authorization is complete
            client?.setIsLoggedIn(false);
        }
    }, [accountList, activeAccount, activeLoginid, client, isAuthorized]);

    useEffect(() => {
        initFormErrorMessages(FORM_ERROR_MESSAGES());

        return () => {
            if (timeInterval.current) {
                clearInterval(timeInterval.current);
            }
        };
    }, []);

    useEffect(() => {
        if (common && currentLang) {
            common.setCurrentLanguage(currentLang);
        }
    }, [currentLang, common]);

    // Type-safe interface for API with time() method
    interface ApiWithTime {
        time(): Promise<TSocketResponseData<'time'>>;
    }

    useEffect(() => {
        const updateServerTime = () => {
            // Fixed type safety: replaced 'as any' with proper interface and runtime check
            // Ensures time() method exists before calling it
            if (!api_base.api || !('time' in api_base.api)) return;
            (api_base.api as ApiWithTime)
                .time()
                .then((res: TSocketResponseData<'time'>) => {
                    common.setServerTime(toMoment(res.time), false);
                })
                .catch(() => {
                    common.setServerTime(toMoment(Date.now()), true);
                });
        };

        // Clear any existing interval before setting up a new one
        if (timeInterval.current) {
            clearInterval(timeInterval.current);
            timeInterval.current = null;
        }

        if (client && !appInitialization.current) {
            if (!api_base?.api) return;
            appInitialization.current = true;

            // Initial time update
            updateServerTime();

            // Schedule updates every 10 seconds
            timeInterval.current = setInterval(updateServerTime, 10000);
        }

        // Cleanup on unmount or dependency change
        return () => {
            if (timeInterval.current) {
                clearInterval(timeInterval.current);
                timeInterval.current = null;
            }
        };
    }, [client, common]);

    const handleMessages = useCallback(
        // Changed parameter type from Record<string, unknown> to unknown to match onMessage signature
        async (res: unknown) => {
            if (!res) return;
            const data = (res as Record<string, unknown>).data as TSocketResponseData<'balance'>;
            const { msg_type, error } = data;

            // Ignore messages from stale/superseded WebSocket instances.
            // Only the current api_base.api instance may authorize session state changes.
            if (api_base.api && currentApiRef.current && api_base.api !== currentApiRef.current) {
                return;
            }

            // InvalidToken is handled by tokenRefreshService (runs on socket open via
            // startValidation() and every 60s). Calling client.logout() here causes
            // premature session termination during reconnect when the Deriv token
            // expires mid-disconnect. Log it and let the token service own the flow.
            if (error?.code === 'InvalidToken') {
                ErrorLogger.warn('Auth', 'WebSocket InvalidToken error; deferring to token refresh service');
                return;
            }

            // AuthorizationRequired means the Deriv access token is no longer valid
            // (e.g. expired during a disconnect/reconnect cycle). Delegate to the
            // token refresh service which clears auth data and redirects to OAuth.
            // Do NOT call client.logout() here — that closes the WebSocket and
            // terminates the ProProfit Space session prematurely.
            if (error?.code === 'AuthorizationRequired') {
                // Ignore messages from stale/superseded WebSocket instances.
                if (api_base.api && currentApiRef.current && api_base.api !== currentApiRef.current) {
                    return;
                }
                // Deduplicate: only one recovery flow at a time.
                if (authRecoveryInProgress.current) return;
                authRecoveryInProgress.current = true;
                void tokenRefreshService.handleTokenExpiry().finally(() => {
                    authRecoveryInProgress.current = false;
                });
                return;
            }

            // DisabledClient is a permanent account-state issue requiring full logout.
            if (error?.code === 'DisabledClient') {
                clearInvalidTokenParams();
                await client?.logout();
            }

            if (msg_type === 'balance' && data && !error) {
                const balance = data.balance;
                if (balance && typeof balance.balance === 'number') {
                    client.setBalance(balance.balance.toString());

                    if (balance.currency) {
                        client.setCurrency(balance.currency);
                    }
                }
            }
        },
        // Fixed memory leak: removed handleLogout from deps as it's not used in function body
        // Only client is actually referenced (line 129), preventing unnecessary re-subscriptions
        [client]
    );

    useEffect(() => {
        // Track the current API instance so stale WebSocket messages cannot
        // trigger session state changes after a reconnect.
        currentApiRef.current = api_base?.api ?? null;

        // Keep the central message handler subscribed at all times (not just
        // when !isAuthorizing) so that balance responses and authorization
        // errors are never missed during initial authorization, OAuth callback
        // processing, WebSocket reconnection, or payout proposal requests.
        if (client) {
            const subscription = api_base?.api?.onMessage().subscribe(handleMessages);
            // Fixed unsubscribe type - only store if subscription exists
            if (subscription) {
                msg_listener.current = { unsubscribe: subscription.unsubscribe };
            }
        }

        return () => {
            if (msg_listener.current) {
                msg_listener.current.unsubscribe?.();
            }
        };
    }, [connectionStatus, handleMessages, client]);

    useEffect(() => {
        if (!isAuthorizing && isAuthorized && !accountInitialization.current && client) {
            accountInitialization.current = true;
            const client_information: TClientInformation = {
                loginid: activeAccount?.loginid,
                email: '',
                currency: client?.currency,
                residence: '',
                first_name: '',
                last_name: '',
                preferred_language: '',
                user_id:
                    (api_base.account_info &&
                    typeof api_base.account_info === 'object' &&
                    'user_id' in api_base.account_info
                        ? (api_base.account_info as { user_id: number }).user_id
                        : null) || activeLoginid,
            };

            Cookies.set('client_information', JSON.stringify(client_information), {
                domain: currentDomain,
            });
        }
    }, [isAuthorizing, isAuthorized, client, activeAccount?.loginid, activeLoginid, currentDomain]);

    return <>{children}</>;
});

export default CoreStoreProvider;
