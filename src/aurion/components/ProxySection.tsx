import React, { useCallback, useEffect, useState } from 'react';
import host from '@plugin-host';
import {
  AccountState,
  ListProxiesResponse,
  ProxyAccountInfo,
  UnlockCodeResponse,
} from '../api.ts';
import { initAurionAPI } from '../utils.ts';

type ProxySectionProps = {
  accountId?: string;
  busy?: boolean;
};

function formatStateBadge(state: ProxyAccountInfo['state']): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  switch (state) {
    case 'held':
      return {
        label: host.i18n.t('settings.proxy.state_held'),
        bg: 'rgba(220, 38, 38, 0.1)',
        color: 'var(--color-destructive, #dc2626)',
        border: 'rgba(220, 38, 38, 0.35)',
      };
    case 'pending_password_reset':
      return {
        label: host.i18n.t('settings.proxy.state_pending_reset'),
        bg: 'rgba(217, 119, 6, 0.12)',
        color: '#b45309',
        border: 'rgba(217, 119, 6, 0.35)',
      };
    case 'active':
    default:
      return {
        label: host.i18n.t('settings.proxy.state_active'),
        bg: 'rgba(22, 163, 74, 0.1)',
        color: '#15803d',
        border: 'rgba(22, 163, 74, 0.3)',
      };
  }
}

export function ProxySection({ accountId, busy = false }: ProxySectionProps) {
  const [data, setData] = useState<ListProxiesResponse>({ proxy_for: [], proxies: [] });
  const [accountState, setAccountState] = useState<AccountState | undefined>(undefined);
  const [loadingList, setLoadingList] = useState(false);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);

  const [newProxyUsername, setNewProxyUsername] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [activeCodeBox, setActiveCodeBox] = useState<{
    code: UnlockCodeResponse;
    regenerated: boolean;
    copied: boolean;
  } | null>(null);

  const isPendingPasswordReset = accountState === 'pending_password_reset';
  const isDisabled = busy || loadingList || actionBusyKey !== null || isPendingPasswordReset;

  const loadProxies = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const api = await initAurionAPI();
      const me = await api.getMe();
      setAccountState(me.state);

      if (me.state === 'pending_password_reset') {
        setData({ proxy_for: [], proxies: [] });
        return;
      }

      const res = await api.getProxies();
      setData({
        proxy_for: res.proxy_for || [],
        proxies: res.proxies || [],
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : host.i18n.t('settings.proxy.err_load'));
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadProxies();
  }, [loadProxies, accountId]);

  async function handleAddProxy() {
        const result = await host.ui.prompt({
          title: host.i18n.t('settings.proxy.add_tip'),
          fields: [{ 
            name: 'username', 
            label: host.i18n.t('settings.proxy.add_placeholder'), 
            type: 'text', 
            required: true 
          }]
        });
    if (!result) return;

    const clean = result.username.trim();
    if (!clean || isDisabled) return;

    setActionBusyKey('add-proxy');
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await (await initAurionAPI()).addProxy({ proxyUsername: clean });
      setNewProxyUsername('');
      setInfoMsg(`${host.i18n.t('settings.proxy.info_added')} ${clean}.`);
      await loadProxies();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : host.i18n.t('settings.proxy.err_add'));
    } finally {
      setActionBusyKey(null);
    }
  }

  async function handleRemoveProxy(proxy: ProxyAccountInfo) {
    if (isDisabled) return;
    setActionBusyKey(`remove-${proxy.id}`);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await (await initAurionAPI()).removeProxy({ proxyId: proxy.id });
      setInfoMsg(`${host.i18n.t('settings.proxy.info_removed')} ${proxy.username}.`);
      await loadProxies();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : host.i18n.t('settings.proxy.err_remove'));
    } finally {
      setActionBusyKey(null);
    }
  }

  async function handleHoldAccount(target: ProxyAccountInfo) {
    if (isDisabled) return;
    setActionBusyKey(`hold-${target.id}`);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await (await initAurionAPI()).holdAccount({ targetUserId: target.id });
      setActiveCodeBox({ code: res, regenerated: false, copied: false });
      setInfoMsg(`${host.i18n.t('settings.proxy.info_held')} ${target.username}.`);
      await loadProxies();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : host.i18n.t('settings.proxy.err_hold'));
    } finally {
      setActionBusyKey(null);
    }
  }

  async function handleRegenerateCode(target: ProxyAccountInfo) {
    if (isDisabled) return;
    setActionBusyKey(`regen-${target.id}`);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await (await initAurionAPI()).regenerateUnlockCode({ targetUserId: target.id });
      setActiveCodeBox({ code: res, regenerated: true, copied: false });
      setInfoMsg(`${host.i18n.t('settings.proxy.info_regenerated')} ${target.username}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : host.i18n.t('settings.proxy.err_regenerate'));
    } finally {
      setActionBusyKey(null);
    }
  }

  async function handleCopyCode(codeStr: string) {
    try {
      await navigator.clipboard.writeText(codeStr);
      setActiveCodeBox((prev) => (prev ? { ...prev, copied: true } : null));
    } catch {
      setErrorMsg(host.i18n.t('settings.proxy.err_copy'));
    }
  }

  const cardStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    borderTop: '1px solid var(--color-border, #e2e8f0)',
    paddingTop: '16px',
    marginTop: '8px',
  };

  const subBoxStyle: React.CSSProperties = {
    borderTop: '1px solid var(--color-border, #e2e8f0)',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  };

  const subBoxStyleLight: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  };

  const rowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    padding: '8px 10px',
    borderRadius: '0.375rem',
    border: '1px solid var(--color-border, #e2e8f0)',
    backgroundColor: 'var(--color-background, #ffffff)',
    flexWrap: 'wrap',
  };

  const inputStyle: React.CSSProperties = {
    flex: '1 1 200px',
    height: '2.25rem',
    padding: '0 0.75rem',
    borderRadius: '0.375rem',
    border: '1px solid var(--color-border, #e2e8f0)',
    backgroundColor: 'var(--color-background, #ffffff)',
    color: 'var(--color-foreground, #0f172a)',
    fontSize: '0.875rem',
    outline: 'none',
  };

  const dangerBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '0.375rem',
    fontWeight: 500,
    fontSize: '0.875rem',
    height: '2rem',
    padding: '0 0.75rem',
    cursor: 'pointer',
    border: '1px solid rgba(220, 38, 38, 0.35)',
    backgroundColor: 'rgba(220, 38, 38, 0.08)',
    color: 'var(--color-destructive, #dc2626)',
    transition: 'all 150ms ease',
  };

  return (
    <section style={cardStyle} aria-label={host.i18n.t('settings.proxy.title')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>
            {host.i18n.t('settings.proxy.title')}
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--color-muted-foreground, #64748b)' }}>
            {host.i18n.t('settings.proxy.desc')}
          </p>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          style={{
            padding: '10px 12px',
            borderRadius: '0.375rem',
            border: '1px solid rgba(220, 38, 38, 0.4)',
            backgroundColor: 'rgba(220, 38, 38, 0.08)',
            color: 'var(--color-destructive, #dc2626)',
            fontSize: '0.875rem',
          }}
        >
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div
          role="status"
          style={{
            padding: '10px 12px',
            borderRadius: '0.375rem',
            border: '1px solid var(--color-border, #e2e8f0)',
            backgroundColor: 'var(--color-muted, #f1f5f9)',
            fontSize: '0.875rem',
          }}
        >
          {infoMsg}
        </div>
      )}

      {isPendingPasswordReset ? (
        <div
          role="status"
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '12px 16px',
            borderRadius: '8px',
            background: 'color-mix(in srgb, var(--color-destructive, #dc2626) 8%, transparent)',
            border: '1px solid color-mix(in srgb, var(--color-destructive, #dc2626) 22%, transparent)',
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '9999px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              background: 'color-mix(in srgb, var(--color-destructive, #dc2626) 20%, transparent)',
              color: 'var(--color-destructive, #dc2626)',
            }}
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              flex: '1 1 0%',
              minWidth: '0px',
            }}
          >
            <div
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--color-destructive, #dc2626)',
              }}
            >
              {host.i18n.t('settings.proxy.state_pending_reset')}
            </div>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 500,
                color: 'var(--color-foreground)',
                opacity: 0.95,
              }}
            >
              {host.i18n.t('settings.proxy.state_pending_reset_description')}
            </div>
          </div>
        </div>
      ) : (
        <>
          {activeCodeBox && (
            <div
              style={{
                padding: '12px',
                borderRadius: '0.375rem',
                border: '1px solid rgba(217, 119, 6, 0.45)',
                backgroundColor: 'rgba(217, 119, 6, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <strong style={{ fontSize: '0.875rem' }}>
                  {activeCodeBox.regenerated
                    ? host.i18n.t('settings.proxy.code_regenerated_title')
                    : host.i18n.t('settings.proxy.code_generated_title')}{' '}
                  — <code>{activeCodeBox.code.username}</code>
                </strong>
                <button
                  type="button"
                  className="menu-dots-btn"
                  onClick={() => setActiveCodeBox(null)}
                  aria-label={host.i18n.t('settings.proxy.close_code')}
                >
                  ✕
                </button>
              </div>
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
                {host.i18n.t('settings.proxy.code_hint')}
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <code
                  style={{
                    padding: '6px 10px',
                    borderRadius: '0.375rem',
                    border: '1px solid var(--color-border, #e2e8f0)',
                    backgroundColor: 'var(--color-background, #ffffff)',
                    fontSize: '1rem',
                    fontWeight: 600,
                    letterSpacing: '0.08em',
                  }}
                >
                  {activeCodeBox.code.unlock_code}
                </code>
                <button
                  type="button"
                  className="composer-btn"
                  style={{ height: '2rem', padding: '0 0.75rem', fontSize: '0.8125rem' }}
                  onClick={() => void handleCopyCode(activeCodeBox.code.unlock_code)}
                >
                  {activeCodeBox.copied ? host.i18n.t('settings.proxy.copied') : host.i18n.t('settings.proxy.copy')}
                </button>
              </div>
            </div>
          )}

          {/* 1. Personnes ayant procuration sur mon compte */}
          <div style={subBoxStyleLight}>

             <button
                      type="button"
                      className="composer-btn"
                      style={{ width: '100%' }}
                      disabled={busy}
                      onClick={() => handleAddProxy()}
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="1rem"
                        height="1rem"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ marginRight: '0.5rem' }}
                        aria-hidden="true"
                      >
                        <path d="M5 12h14" />
                        <path d="M12 5v14" />
                      </svg>
                      {host.i18n.t('settings.proxy.add_tip')}
                    </button>


            {data.proxies.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
                {host.i18n.t('settings.proxy.no_proxies')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {data.proxies.map((proxy) => {
                  const badge = formatStateBadge(proxy.state);
                  const isRemoving = actionBusyKey === `remove-${proxy.id}`;
                  return (
                    <div key={proxy.id} style={rowStyle}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 500, fontSize: '0.875rem' }}>{proxy.username}</span>
                        <span
                          style={{
                            fontSize: '0.75rem',
                            padding: '2px 8px',
                            borderRadius: '0.375rem',
                            backgroundColor: badge.bg,
                            color: badge.color,
                            border: `1px solid ${badge.border}`,
                          }}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        style={dangerBtnStyle}
                        disabled={isDisabled}
                        onClick={() => void handleRemoveProxy(proxy)}
                      >
                        {isRemoving ? host.i18n.t('settings.proxy.removing') : host.i18n.t('settings.proxy.remove_btn')}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. Comptes sur lesquels j'ai procuration */}
          <div style={subBoxStyle}>
            <div style={{ fontSize: '0.875rem', fontWeight: 600, marginTop: '12px' }}>
              {host.i18n.t('settings.proxy.proxy_for_title')}
            </div>

            {data.proxy_for.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
                {host.i18n.t('settings.proxy.no_proxy_for')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {data.proxy_for.map((target) => {
                  const badge = formatStateBadge(target.state);
                  const isHolding = actionBusyKey === `hold-${target.id}`;
                  const isRegening = actionBusyKey === `regen-${target.id}`;
                  const isHeld = target.state === 'held';

                  return (
                    <div key={target.id} style={rowStyle}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 500, fontSize: '0.875rem' }}>{target.username}</span>
                        <span
                          style={{
                            fontSize: '0.75rem',
                            padding: '2px 8px',
                            borderRadius: '0.375rem',
                            backgroundColor: badge.bg,
                            color: badge.color,
                            border: `1px solid ${badge.border}`,
                          }}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {isHeld && (
                          <button
                            type="button"
                            className="composer-btn"
                            style={{ height: '2rem', padding: '0 0.75rem', fontSize: '0.8125rem' }}
                            disabled={isDisabled}
                            onClick={() => void handleRegenerateCode(target)}
                          >
                            {isRegening
                              ? host.i18n.t('settings.proxy.regenerating')
                              : host.i18n.t('settings.proxy.regenerate_btn')}
                          </button>
                        )}
                        {!isHeld && (
                          <button
                            type="button"
                            style={dangerBtnStyle}
                            disabled={isDisabled || isHeld}
                            title={host.i18n.t('settings.proxy.hold_tip')}
                            onClick={() => void handleHoldAccount(target)}
                          >
                            {isHolding
                              ? host.i18n.t('settings.proxy.holding')
                              : host.i18n.t('settings.proxy.hold_btn')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}