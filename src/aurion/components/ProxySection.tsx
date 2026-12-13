import React, { useCallback, useEffect, useState } from 'react';
import {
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
        label: 'En veille (held)',
        bg: 'rgba(220, 38, 38, 0.1)',
        color: 'var(--color-destructive, #dc2626)',
        border: 'rgba(220, 38, 38, 0.35)',
      };
    case 'pending_password_reset':
      return {
        label: 'Changement de mot de passe requis',
        bg: 'rgba(217, 119, 6, 0.12)',
        color: '#b45309',
        border: 'rgba(217, 119, 6, 0.35)',
      };
    case 'active':
    default:
      return {
        label: 'Actif',
        bg: 'rgba(22, 163, 74, 0.1)',
        color: '#15803d',
        border: 'rgba(22, 163, 74, 0.3)',
      };
  }
}

export function ProxySection({ accountId, busy = false }: ProxySectionProps) {
  const [data, setData] = useState<ListProxiesResponse>({ proxy_for: [], proxies: [] });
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

  const isDisabled = busy || loadingList || actionBusyKey !== null;

  const loadProxies = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const res = await (await initAurionAPI()).getProxies();
      setData({
        proxy_for: res.proxy_for || [],
        proxies: res.proxies || [],
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de charger les procurations.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadProxies();
  }, [loadProxies, accountId]);

  async function handleAddProxy(e: React.FormEvent) {
    e.preventDefault();
    const clean = newProxyUsername.trim();
    if (!clean || isDisabled) return;

    setActionBusyKey('add-proxy');
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await (await initAurionAPI()).addProxy({ proxyUsername: clean });
      setNewProxyUsername('');
      setInfoMsg(`Procuration accordée à ${clean}.`);
      await loadProxies();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erreur lors de l'ajout du mandataire.");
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
      setInfoMsg(`Procuration retirée pour ${proxy.username}.`);
      await loadProxies();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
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
      setInfoMsg(`Le compte ${target.username} a été mis en veille.`);
      await loadProxies();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la mise en veille.');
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
      setInfoMsg(`Nouveau code généré pour ${target.username}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la régénération du code.');
    } finally {
      setActionBusyKey(null);
    }
  }

  async function handleCopyCode(codeStr: string) {
    try {
      await navigator.clipboard.writeText(codeStr);
      setActiveCodeBox((prev) => (prev ? { ...prev, copied: true } : null));
    } catch {
      setErrorMsg('Copie automatique impossible, sélectionnez le code manuellement.');
    }
  }

  const cardStyle: React.CSSProperties = {
    border: '1px solid var(--color-border, #e2e8f0)',
    borderRadius: '0.5rem',
    backgroundColor: 'var(--color-background, #ffffff)',
    color: 'var(--color-foreground, #0f172a)',
    padding: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  };

  const subBoxStyle: React.CSSProperties = {
    border: '1px solid var(--color-border, #e2e8f0)',
    borderRadius: '0.375rem',
    backgroundColor: 'var(--color-muted, #f8fafc)',
    padding: '12px',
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
    <section style={cardStyle} aria-label="Procuration et mise en veille d'urgence">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>
            Procuration &amp; mise en veille d&apos;urgence
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '0.875rem', color: 'var(--color-muted-foreground, #64748b)' }}>
            Désignez des personnes de confiance pouvant bloquer votre compte à distance sans lire vos données, ou gérez les comptes dont vous êtes mandataire.
          </p>
        </div>
        <button
          type="button"
          className="composer-btn"
          style={{ height: '2rem', padding: '0 0.75rem', fontSize: '0.8125rem' }}
          disabled={isDisabled}
          onClick={() => void loadProxies()}
        >
          {loadingList ? 'Chargement...' : 'Actualiser'}
        </button>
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
              {activeCodeBox.regenerated ? 'Nouveau code de déblocage' : 'Code de déblocage généré'} —{' '}
              <code>{activeCodeBox.code.username}</code>
            </strong>
            <button
              type="button"
              className="menu-dots-btn"
              onClick={() => setActiveCodeBox(null)}
              aria-label="Fermer l'affichage du code"
            >
              ✕
            </button>
          </div>
          <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
            Transmettez ce code unique aux personnes autorisées. Le propriétaire devra fournir ce code et son mot de passe, puis changer de mot de passe pour réactiver le compte.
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
              {activeCodeBox.copied ? 'Copié' : 'Copier'}
            </button>
          </div>
        </div>
      )}

      {/* 1. Personnes ayant procuration sur mon compte */}
      <div style={subBoxStyle}>
        <div style={{ fontSize: '0.875rem', fontWeight: 600 }}>
          Mes mandataires (peuvent mettre mon compte en veille)
        </div>

        <form style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input
            type="text"
            value={newProxyUsername}
            onChange={(e) => setNewProxyUsername(e.target.value)}
            placeholder="Nom d'utilisateur de confiance..."
            disabled={isDisabled}
            style={inputStyle}
            aria-label="Nom d'utilisateur à ajouter comme mandataire"
          />
          <button
            className="composer-btn"
            disabled={isDisabled || !newProxyUsername.trim()}
            type="button"
            onClick={(e) => void handleAddProxy(e)}
          >
            {actionBusyKey === 'add-proxy' ? 'Ajout...' : 'Ajouter'}
          </button>
        </form>

        {data.proxies.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
            Aucun mandataire configuré sur ce compte.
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
                        borderRadius: '9999px',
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
                    {isRemoving ? 'Suppression...' : 'Retirer'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Comptes sur lesquels j'ai procuration */}
      <div style={subBoxStyle}>
        <div style={{ fontSize: '0.875rem', fontWeight: 600 }}>
          Comptes dont je suis mandataire (mise en veille &amp; code de déblocage)
        </div>

        {data.proxy_for.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-muted-foreground, #64748b)' }}>
            Vous n&apos;avez pas de procuration active sur d&apos;autres comptes.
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
                        borderRadius: '9999px',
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
                        {isRegening ? 'Régénération...' : 'Régénérer le code'}
                      </button>
                    )}

                    <button
                      type="button"
                      style={dangerBtnStyle}
                      disabled={isDisabled || isHeld}
                      title={
                        isHeld
                          ? 'Le compte est déjà en veille'
                          : 'Bloquer immédiatement ce compte et générer un code de déblocage'
                      }
                      onClick={() => void handleHoldAccount(target)}
                    >
                      {isHolding ? 'Blocage...' : isHeld ? 'Déjà en veille' : 'Mettre en veille'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}