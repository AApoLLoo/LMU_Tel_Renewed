import { useState, useCallback } from 'react';
import {
    API_BASE_URL, LMU_API_BASE_URL, VPS_BRIDGE_SETUPS_LIST, VPS_BRIDGE_SETUPS_APPLY,
    SETUPS_LIST_ENDPOINTS, SETUPS_LOAD_ENDPOINTS
} from '../constants';

export interface SetupSummary {
    id: string;
    name: string;
    car?: string;
    updatedAt?: string;
}

const normalizeSetupList = (raw: unknown): SetupSummary[] => {
    const source = Array.isArray(raw)
        ? raw
        : (raw && typeof raw === 'object' && Array.isArray((raw as any).setups) ? (raw as any).setups : []);

    return source
        .map((entry: any, idx: number) => {
            if (typeof entry === 'string') {
                return { id: entry, name: entry } as SetupSummary;
            }

            if (!entry || typeof entry !== 'object') return null;

            const id = String(entry.id ?? entry.setupId ?? entry.name ?? `setup-${idx}`);
            const name = String(entry.name ?? entry.label ?? entry.setupName ?? id);
            return {
                id,
                name,
                car: entry.car ? String(entry.car) : undefined,
                updatedAt: entry.updatedAt ? String(entry.updatedAt) : undefined
            } as SetupSummary;
        })
        .filter(Boolean) as SetupSummary[];
};

export const useSetups = () => {
    const [setups, setSetups] = useState<SetupSummary[]>([]);
    const [setupsLoading, setSetupsLoading] = useState(false);
    const [setupsError, setSetupsError] = useState<string | null>(null);
    const [setupApplyStatus, setSetupApplyStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [applyingSetupId, setApplyingSetupId] = useState<string | null>(null);
    const [lastTestedEndpoints, setLastTestedEndpoints] = useState<{ list: string; load: string }>({ list: '', load: '' });

    const fetchSetups = useCallback(async () => {
        setSetupsLoading(true);
        setSetupsError(null);
        try {
            let response: Response | null = null;
            let successUrl = '';

            // Try VPS proxy first (CORS-safe)
            console.log(`[Setup] Trying VPS proxy GET ${API_BASE_URL}${VPS_BRIDGE_SETUPS_LIST}`);
            try {
                const proxyUrl = `${API_BASE_URL}${VPS_BRIDGE_SETUPS_LIST}`;
                const proxyResp = await fetch(proxyUrl);
                if (proxyResp.ok) {
                    const payload = await proxyResp.json();
                    setSetups(normalizeSetupList(payload));
                    setLastTestedEndpoints(prev => ({ ...prev, list: `VPS:${VPS_BRIDGE_SETUPS_LIST}` }));
                    setSetupsLoading(false);
                    return;
                }
            } catch {
                console.log(`[Setup] VPS proxy failed, trying local endpoints...`);
            }

            for (const endpoint of SETUPS_LIST_ENDPOINTS) {
                const url = `${LMU_API_BASE_URL}${endpoint}`;
                console.log(`[Setup] Trying GET ${url}`);
                try {
                    response = await fetch(url);
                    if (response.ok) {
                        successUrl = endpoint;
                        break;
                    }
                } catch {
                    // Continue to next endpoint
                }
            }

            if (!response || !response.ok) {
                setSetupsError(`Tried endpoints: ${SETUPS_LIST_ENDPOINTS.join(', ')} -> all returned 404 or failed`);
                setSetups([]);
                return;
            }

            const payload = await response.json();
            setSetups(normalizeSetupList(payload));
            setLastTestedEndpoints(prev => ({ ...prev, list: successUrl }));
        } catch (error) {
            setSetupsError(error instanceof Error ? error.message : 'Unable to fetch setups');
            setSetups([]);
        } finally {
            setSetupsLoading(false);
        }
    }, []);

    const applySetup = useCallback(async (setupId: string) => {
        if (!setupId) return;

        setApplyingSetupId(setupId);
        setSetupApplyStatus(null);
        try {
            let response: Response | null = null;
            let successUrl = '';

            // Try VPS proxy first (CORS-safe)
            console.log(`[Setup] Trying VPS proxy POST ${API_BASE_URL}${VPS_BRIDGE_SETUPS_APPLY} with setupId=${setupId}`);
            try {
                const proxyUrl = `${API_BASE_URL}${VPS_BRIDGE_SETUPS_APPLY}`;
                const proxyResp = await fetch(proxyUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ setupId })
                });

                if (proxyResp.ok || proxyResp.status === 200 || proxyResp.status === 201) {
                    const payload = await proxyResp.json().catch(() => ({}));
                    if (payload?.ok !== false) {
                        setLastTestedEndpoints(prev => ({ ...prev, load: `VPS:${VPS_BRIDGE_SETUPS_APPLY}` }));
                        setSetupApplyStatus({ type: 'success', message: payload?.message || `Setup '${setupId}' loaded` });
                        setApplyingSetupId(null);
                        return;
                    }
                }
            } catch {
                console.log(`[Setup] VPS proxy failed, trying local endpoints...`);
            }

            for (const endpoint of SETUPS_LOAD_ENDPOINTS) {
                const url = `${LMU_API_BASE_URL}${endpoint}`;
                console.log(`[Setup] Trying POST ${url} with setupId=${setupId}`);
                try {
                    response = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ setupId })
                    });
                    if (response.ok || response.status === 200 || response.status === 201) {
                        successUrl = endpoint;
                        break;
                    }
                } catch {
                    // Continue to next endpoint
                }
            }

            if (!response) {
                setSetupApplyStatus({ type: 'error', message: 'All POST endpoints failed for setup load' });
                return;
            }

            const payload = await response.json().catch(() => ({}));
            if (!response.ok || payload?.ok === false) {
                setSetupApplyStatus({
                    type: 'error',
                    message: payload?.message || `Endpoint ${successUrl} returned HTTP ${response.status}`
                });
                return;
            }

            setLastTestedEndpoints(prev => ({ ...prev, load: successUrl }));
            setSetupApplyStatus({ type: 'success', message: payload?.message || `Setup '${setupId}' loaded` });
        } catch (error) {
            setSetupApplyStatus({
                type: 'error',
                message: error instanceof Error ? error.message : `Failed to load setup '${setupId}'`
            });
        } finally {
            setApplyingSetupId(null);
        }
    }, []);

    return { setups, setupsLoading, setupsError, setupApplyStatus, applyingSetupId, fetchSetups, applySetup, lastTestedEndpoints };
};
