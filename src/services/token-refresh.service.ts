import { clearAuthInfo, getAuthInfo } from '@/external/deriv-core';
import { setAuthData, setIsAuthorized, setAccountList } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { clearAuthData as clearLegacyAuthData } from '@/utils/auth-utils';
import { ErrorLogger } from '@/utils/error-logger';

const TOKEN_REFRESH_MARGIN_MS = 2 * 60 * 1000; // Check expiry 2 minutes before actual expiry
const TOKEN_VALIDATION_INTERVAL_MS = 60 * 1000; // Check token validity every minute

class TokenRefreshService {
    private static instance: TokenRefreshService | null = null;
    private validationInterval: ReturnType<typeof setInterval> | null = null;

    static getInstance(): TokenRefreshService {
        if (!TokenRefreshService.instance) {
            TokenRefreshService.instance = new TokenRefreshService();
        }
        return TokenRefreshService.instance;
    }

    startValidation = (): void => {
        this.stopValidation();
        this.validationInterval = setInterval(() => {
            this.validateAndRefreshIfNeeded();
        }, TOKEN_VALIDATION_INTERVAL_MS);
    };

    stopValidation = (): void => {
        if (this.validationInterval) {
            clearInterval(this.validationInterval);
            this.validationInterval = null;
        }
    };

    validateAndRefreshIfNeeded = async (): Promise<void> => {
        const authInfo = getAuthInfo();
        if (!authInfo) return;

        const now = Date.now();
        const expiresAt = authInfo.expires_at * 1000;

        // Deriv third-party OAuth apps do not issue refresh tokens, so an
        // access token nearing expiry cannot be silently renewed. Clear auth
        // data and redirect the user to OAuth Authorization Code + PKCE.
        if (now + TOKEN_REFRESH_MARGIN_MS >= expiresAt) {
            await this.handleTokenExpiry();
        }
    };

    handleTokenExpiry = async (): Promise<void> => {
        ErrorLogger.warn('TokenRefresh', 'Access token expired, clearing auth data');

        clearAuthInfo();
        clearLegacyAuthData();
        setAuthData(null);
        setIsAuthorized(false);
        setAccountList([]);
        DerivWSAccountsService.clearStoredAccounts();
        DerivWSAccountsService.clearCache();

        localStorage.removeItem('active_loginid');
        localStorage.removeItem('account_type');

        // Redirect to OAuth login
        const { generateOAuthURL } = await import('@/components/shared');
        const oauthUrl = await generateOAuthURL();
        if (oauthUrl) {
            window.location.replace(oauthUrl);
        }
    };

    destroy = (): void => {
        this.stopValidation();
    };
}

export const tokenRefreshService = TokenRefreshService.getInstance();
