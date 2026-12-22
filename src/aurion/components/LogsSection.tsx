import React, { useCallback, useEffect, useState } from 'react';
import host from '@plugin-host';
import { LogType, UserLog } from '../api.ts';
import { initAurionAPI } from '../utils.ts';

type LogsSectionProps = {
  accountId?: string;
  busy?: boolean;
};

type LogTone =  'warn' | 'error' | 'muted';

const LOG_TYPE_FILTERS: Array<{ value: '' | LogType; labelKey: string; fallback: string }> = [
  { value: '', labelKey: 'settings.logs.filter_all', fallback: 'Tous' },
  {
    value: 'recovery_requested_by_truster_user',
    labelKey: 'settings.logs.type_recovery_requested',
    fallback: 'Demandes de récupération',
  },
  {
    value: 'recovery_accessed_by_truster_user',
    labelKey: 'settings.logs.type_recovery_accessed',
    fallback: 'Accès contact de confiance',
  },
  {
    value: 'recovery_accessed_by_words',
    labelKey: 'settings.logs.type_recovery_words',
    fallback: 'Accès par mots',
  },
  {
    value: 'account_placed_on_hold_by',
    labelKey: 'settings.logs.type_hold',
    fallback: 'Compte mis en attente',
  },
  {
    value: 'password_changed',
    labelKey: 'settings.logs.type_password_changed',
    fallback: 'Mot de passe modifié',
  },
];

function isCanceledRecoveryLog(log: UserLog): boolean {
  return (
    log.type === 'recovery_requested_by_truster_user' &&
    log.data.toLowerCase().startsWith('canceled:')
  );
}

function formatLogMeta(log: UserLog): {
  title: string;
  detail: string;
  tone: LogTone;
  badgeText?: string;
} {
  const canceled = isCanceledRecoveryLog(log);
  const rawDetail = canceled ? log.data.slice('canceled:'.length).trim() : log.data;

  switch (log.type) {
    case 'recovery_requested_by_truster_user':
      return {
        title: host.i18n?.t('settings.logs.type_recovery_requested'),
        detail: rawDetail || '—',
        tone: canceled ? 'muted' : 'warn',
        badgeText: canceled
          ? host.i18n?.t('settings.logs.canceled_badge')
          : host.i18n?.t('settings.logs.pending_badge')
      };
    case 'recovery_accessed_by_truster_user':
      return {
        title: host.i18n?.t('settings.logs.type_recovery_accessed'),
        detail: rawDetail || '—',
        tone: 'error',
      };
    case 'recovery_accessed_by_words':
      return {
        title: host.i18n?.t('settings.logs.type_recovery_words'),
        detail: rawDetail || '—',
        tone: 'warn',
      };
    case 'account_placed_on_hold_by':
      return {
        title: host.i18n?.t('settings.logs.type_hold'),
        detail: rawDetail ? `${rawDetail}` : '—',
        tone: 'error',
      };
    case 'password_changed':
      return {
        title: host.i18n?.t('settings.logs.type_password_changed'),
        detail: rawDetail || '—',
        tone: 'muted',
      };
    default:
      return {
        title: log.type,
        detail: rawDetail || '—',
        tone: 'muted',
      };
  }
}

function getToneColor(tone: LogTone): string {
  switch (tone) {
    case 'error':
      return 'var(--color-destructive, #dc2626)';
    case 'warn':
      return 'var(--color-warning, #d97706)';
    case 'muted':
    default:
      return 'var(--color-muted-foreground, #64748b)';
  }
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function LogsSection({ accountId, busy = false }: LogsSectionProps) {
  const pageSize = 20;
  const [logs, setLogs] = useState<UserLog[]>([]);
  const [typeFilter, setTypeFilter] = useState<'' | LogType>('');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const [loading, setLoading] = useState(false);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const isDisabled = busy || loading || cancelingId !== null;

  const loadLogs = useCallback(
    async (nextOffset: number, nextType: '' | LogType) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const api = await initAurionAPI();
        const res = await api.getLogs({
          limit: pageSize,
          offset: nextOffset,
          type: nextType || undefined,
        });
        const list = res.logs || [];
        setLogs(list);
        setOffset(nextOffset);
        setHasMore(list.length === pageSize);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : host.i18n?.t('settings.logs.err_load'),
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadLogs(0, typeFilter);
  }, [loadLogs, accountId, typeFilter]);

  async function handleCancelRecovery(log: UserLog) {
    if (isDisabled || log.type !== 'recovery_requested_by_truster_user' || isCanceledRecoveryLog(log)) {
      return;
    }

    setCancelingId(log.id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const api = await initAurionAPI();
      const updated = await api.cancelRecoveryRequestLog(log.id);
      setLogs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setInfoMsg(
        host.i18n?.t('settings.logs.info_canceled'),
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : host.i18n?.t('settings.logs.err_cancel'),
      );
    } finally {
      setCancelingId(null);
    }
  }

  const sectionStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    borderTop: '1px solid var(--color-border, #e2e8f0)',
    paddingTop: '16px',
    marginTop: '8px',
  };

  const selectStyle: React.CSSProperties = {
    height: '2.125rem',
    padding: '0 0.625rem',
    borderRadius: '0.375rem',
    border: '1px solid var(--color-border, #e2e8f0)',
    backgroundColor: 'var(--color-background, #ffffff)',
    color: 'var(--color-foreground, #0f172a)',
    fontSize: '0.8125rem',
  };

  return (
    <section
      style={sectionStyle}
      aria-label={host.i18n?.t('settings.logs.title')}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>
            {host.i18n?.t('settings.logs.title')}
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--color-muted-foreground, #64748b)' }}>
            {host.i18n?.t('settings.logs.desc')}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <select
            aria-label={host.i18n?.t('settings.logs.filter_label')}
            value={typeFilter}
            disabled={isDisabled}
            onChange={(e) => setTypeFilter(e.target.value as '' | LogType)}
            style={selectStyle}
          >
            {LOG_TYPE_FILTERS.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {host.i18n?.t(opt.labelKey) || opt.fallback}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="composer-btn"
            style={{ height: '2.125rem', padding: '0 0.75rem', fontSize: '0.8125rem' }}
            disabled={isDisabled}
            onClick={() => void loadLogs(offset, typeFilter)}
          >
            {loading
              ? host.i18n?.t('settings.logs.loading')
              : host.i18n?.t('settings.logs.refresh')}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          style={{
            padding: '10px 12px',
            borderRadius: '8px',
            border: '1px solid color-mix(in srgb, var(--color-destructive, #dc2626) 35%, transparent)',
            background: 'color-mix(in srgb, var(--color-destructive, #dc2626) 10%, transparent)',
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
            borderRadius: '8px',
            border: '1px solid var(--color-border, #e2e8f0)',
            background: 'var(--color-muted, #f1f5f9)',
            fontSize: '0.875rem',
          }}
        >
          {infoMsg}
        </div>
      )}

      {logs.length === 0 && !loading ? (
        <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
          {host.i18n?.t('settings.logs.empty')}
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {logs.map((log) => {
            const meta = formatLogMeta(log);
            const color = getToneColor(meta.tone);
            const canCancel =
              log.type === 'recovery_requested_by_truster_user' && !isCanceledRecoveryLog(log);
            const isCanceling = cancelingId === log.id;

            return (
              <div
                key={log.id}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: `color-mix(in srgb, ${color} 8%, transparent)`,
                  border: `1px solid color-mix(in srgb, ${color} 22%, transparent)`,
                  boxSizing: 'border-box',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 240px', minWidth: 0 }}>
                  <div
                    style={{
                      width: '34px',
                      height: '34px',
                      borderRadius: '9999px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      background: `color-mix(in srgb, ${color} 20%, transparent)`,
                      color,
                    }}
                    aria-hidden="true"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="17"
                      height="17"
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

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          letterSpacing: '0.05em',
                          color,
                        }}
                      >
                        {meta.title}
                      </span>
                      {meta.badgeText && (
                        <span
                          style={{
                            fontSize: '0.75rem',
                            padding: '1px 7px',
                            borderRadius: '0.375rem',
                            background: `color-mix(in srgb, ${color} 14%, transparent)`,
                            color,
                            border: `1px solid color-mix(in srgb, ${color} 30%, transparent)`,
                          }}
                        >
                          {meta.badgeText}
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '0.875rem', fontWeight: 500, wordBreak: 'break-word' }}>
                      {meta.detail}
                    </div>

                    <div style={{ fontSize: '0.75rem', color: 'var(--color-muted-foreground, #64748b)' }}>
                      {formatTimestamp(log.createdAt)}
                    </div>
                  </div>
                </div>

                {canCancel && (
                  <button
                    type="button"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '0.375rem',
                      fontWeight: 500,
                      fontSize: '0.8125rem',
                      height: '2rem',
                      padding: '0 0.75rem',
                      cursor: 'pointer',
                      border: '1px solid rgba(220, 38, 38, 0.35)',
                      backgroundColor: 'rgba(220, 38, 38, 0.08)',
                      color: 'var(--color-destructive, #dc2626)',
                    }}
                    disabled={isDisabled}
                    onClick={() => void handleCancelRecovery(log)}
                  >
                    {isCanceling
                      ? host.i18n?.t('settings.logs.canceling')
                      : host.i18n?.t('settings.logs.cancel_btn')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(offset > 0 || hasMore) && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            className="composer-btn"
            style={{ height: '2rem', padding: '0 0.75rem', fontSize: '0.8125rem' }}
            disabled={isDisabled || offset === 0}
            onClick={() => void loadLogs(Math.max(0, offset - pageSize), typeFilter)}
          >
            {host.i18n?.t('settings.logs.prev')}
          </button>
          <span style={{ fontSize: '0.75rem', color: 'var(--color-muted-foreground, #64748b)' }}>
            {offset + 1} – {offset + logs.length}
          </span>
          <button
            type="button"
            className="composer-btn"
            style={{ height: '2rem', padding: '0 0.75rem', fontSize: '0.8125rem' }}
            disabled={isDisabled || !hasMore}
            onClick={() => void loadLogs(offset + pageSize, typeFilter)}
          >
            {host.i18n?.t('settings.logs.next')}
          </button>
        </div>
      )}
    </section>
  );
}