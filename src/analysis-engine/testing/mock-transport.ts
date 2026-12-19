import { ConnectionState, DerivTransport } from '../transport';

/** A fake Deriv connection for tests. Test-only: never import this from application code. */
export class MockTransport implements DerivTransport {
    state: ConnectionState = 'open';
    subs: { request: any; cb: (m: any) => void; cancelled: boolean }[] = [];
    requests: any[] = [];
    respond: (req: any) => Promise<any> = async () => ({});
    private listeners = new Set<(s: ConnectionState) => void>();

    async send(req: Record<string, unknown>) {
        this.requests.push(req);
        return this.respond(req);
    }
    async subscribe(req: Record<string, unknown>, cb: (m: any) => void) {
        const sub = { request: req, cb, cancelled: false };
        this.subs.push(sub);
        return () => {
            sub.cancelled = true;
        };
    }
    onConnectionChange(cb: (s: ConnectionState) => void) {
        this.listeners.add(cb);
        cb(this.state);
        return () => {
            this.listeners.delete(cb);
        };
    }
    set(state: ConnectionState) {
        this.state = state;
        [...this.listeners].forEach(l => l(state));
    }
    push(tick: any) {
        this.subs.filter(s => !s.cancelled).forEach(s => s.cb({ tick }));
    }
    reconnecting(): boolean {
        return false;
    }
}
