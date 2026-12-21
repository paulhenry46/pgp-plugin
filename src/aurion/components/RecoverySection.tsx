import React, { useCallback, useEffect, useMemo, useState } from 'react';
import host from '@plugin-host';
import {
  AccountState,
  ListRecoveryKeysResponse,
  RecoveryKeyEntry,
  RecoveryKeyType,
} from '../api.ts';
import { addUserKeytoRkey } from '../recovery/user.ts';
import { initAurionAPI } from '../utils.ts';

type RecoverySectionProps = {
  accountId?: string;
  busy?: boolean;
};

function formatRecoveryTypeBadge(type: RecoveryKeyType): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  switch (type) {
    case 'user':
      return {
        label: host.i18n.t('settings.recovery.type_user'),
        bg: 'rgba(37, 99, 235, 0.1)',
        color: '#1d4ed8',
        border: 'rgba(37, 99, 235, 0.3)',
      };
    case 'pass':
      return {
        label: host.i18n.t('settings.recovery.type_pass'),
        bg: 'rgba(217, 119, 6, 0.12)',
        color: '#b45309',
        border: 'rgba(217, 119, 6, 0.35)',
      };
    case 'words':
    default:
      return {
        label: host.i18n.t('settings.recovery.type_words'),
        bg: 'rgba(22, 163, 74, 0.1)',
        color: '#15803d',
        border: 'rgba(22, 163, 74, 0.3)',
      };
  }
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function RecoverySection({ accountId, busy = false }: RecoverySectionProps) {
  const [data, setData] = useState<ListRecoveryKeysResponse>({ recovery_keys: [] });
  const [accountState, setAccountState] = useState<AccountState | undefined>(undefined);
  const [loadingList, setLoadingList] = useState(false);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const isPendingPasswordReset = accountState === 'pending_password_reset';
  const isDisabled = busy || loadingList || actionBusyKey !== null || isPendingPasswordReset;

  const loadRecoveryKeys = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const api = await initAurionAPI();
      const me = await api.getMe();
      setAccountState(me.state);

      if (me.state === 'pending_password_reset') {
        setData({ recovery_keys: [] });
        return;
      }

      const res = await api.getRecoveryKeys();
      setData({
        recovery_keys: res.recovery_keys || [],
        updated_at: res.updated_at,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : host.i18n.t('settings.recovery.err_load'));
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadRecoveryKeys();
  }, [loadRecoveryKeys, accountId]);

  const { secretKeys, userKeys } = useMemo(() => {
    const keys = data.recovery_keys || [];
    return {
      secretKeys: keys.filter((k) => k.type === 'words' || k.type === 'pass'),
      userKeys: keys.filter((k) => k.type === 'user'),
    };
  }, [data.recovery_keys]);

  async function handleAddUserRecovery() {
    if (isDisabled) return;

    const result = await host.ui.prompt({
      title: host.i18n.t('settings.recovery.add_user_title'),
      fields: [
        {
          name: 'email',
          label: host.i18n.t('settings.recovery.add_user_email_label'),
          type: 'text',
          required: true,
        },
        {
          name: 'currentPassword',
          label: host.i18n.t('settings.recovery.current_password_label'),
          type: 'password',
          required: true,
        },
      ],
    });

    if (!result) return;

    const email = String(result.email ?? '').trim();
    const currentPassword = String(result.currentPassword ?? '');

    if (!email || !currentPassword) return;
    if (!isValidEmail(email)) {
      setErrorMsg(host.i18n.t('settings.recovery.err_invalid_email'));
      return;
    }

    setActionBusyKey('add-user');
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await addUserKeytoRkey(currentPassword, email);
      setInfoMsg(`${host.i18n.t('settings.recovery.info_user_added')} ${email}.`);
      await loadRecoveryKeys();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : host.i18n.t('settings.recovery.err_add_user'));
    } finally {
      setActionBusyKey(null);
    }
  }

  // TODO: Brancher l'endpoint API de suppression de clé utilisateur lorsqu'il sera disponible.
  async function handleRemoveUserRecovery(entry: RecoveryKeyEntry) {
    if (isDisabled) return;
    const label = entry.user_mail || entry.key_fingerprint || entry.id || '';
    setErrorMsg(
      `${host.i18n.t('settings.recovery.err_remove_not_implemented')}${label ? ` (${label})` : ''}`
    );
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
    <section style={cardStyle} aria-label={host.i18n.t('settings.recovery.title')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>
            {host.i18n.t('settings.recovery.title')}
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--color-muted-foreground, #64748b)' }}>
            {host.i18n.t('settings.recovery.desc')}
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
              {host.i18n.t('settings.recovery.state_pending_reset_description')}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div style={subBoxStyleLight}>
            <div style={{ fontSize: '0.875rem', fontWeight: 600 }}>
              {host.i18n.t('settings.recovery.secrets_title')}
            </div>
              <button
              type="button"
              className="composer-btn"
              style={{ width: '100%' }}
              disabled={isDisabled}
              onClick={() => void handleAddUserRecovery()}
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
              {actionBusyKey === 'add-user'
                ? host.i18n.t('settings.recovery.adding_user')
                : host.i18n.t('settings.recovery.add_user_btn')}
            </button>

            {secretKeys.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
                {loadingList
                  ? host.i18n.t('settings.recovery.loading')
                  : host.i18n.t('settings.recovery.no_secrets')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {secretKeys.map((entry, idx) => {
                  const badge = formatRecoveryTypeBadge(entry.type);
                  return (
                    <div key={entry.id ?? `${entry.type}-${idx}`} style={rowStyle}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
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
                        <span style={{ fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
                          {entry.alg}
                          {entry.key_fingerprint ? ` · ${entry.key_fingerprint.slice(0, 12)}…` : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {userKeys.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
                {loadingList
                  ? host.i18n.t('settings.recovery.loading')
                  : host.i18n.t('settings.recovery.no_users')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {userKeys.map((entry, idx) => {
                  const badge = formatRecoveryTypeBadge(entry.type);
                  const keyId = entry.id ?? entry.user_mail ?? `user-${idx}`;
                  const isRemoving = actionBusyKey === `remove-${keyId}`;
                  return (
                    <div key={keyId} style={rowStyle}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 500, fontSize: '0.875rem' }}>
                          {entry.user_mail || host.i18n.t('settings.recovery.unknown_user')}
                        </span>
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
                        onClick={() => void handleRemoveUserRecovery(entry)}
                      >
                        {isRemoving
                          ? host.i18n.t('settings.recovery.removing_user')
                          : host.i18n.t('settings.recovery.remove_user_btn')}
                      </button>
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