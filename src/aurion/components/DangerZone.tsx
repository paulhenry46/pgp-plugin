// src/components/settings/DangerZone.tsx
import React from 'react';
import host from '@plugin-host';
import { btn, card } from '../../ui/shared.ts';
import { getDefaultKeyRecord, KeyRecord } from '../../storage.ts';

export interface DangerZoneProps {
  busy?: boolean;
  accountId?: string;
  onChangePassphrase: (rec:KeyRecord) => void;
  onGlobalLogout: () => void;
}

export function DangerZone({
  busy = false,
  accountId,
  onChangePassphrase,
  onGlobalLogout,
}: DangerZoneProps) {
  const dangerColor = 'var(--color-destructive, #dc2626)';

  const handleChangePassphraseClick = async () => {
    const rec = await getDefaultKeyRecord(accountId)
    if(!rec){
        throw new Error("can't find key");
    }
    onChangePassphrase(rec);
  };

  const logout = async () => {
    host.user.logout();
  }

  const rows: Array<{
    key: string;
    title: string;
    description: string;
    actionLabel: string;
    onClick: () => void;
  }> = [
    {
      key: 'change-passphrase',
      title: host.i18n?.t('settings.danger.change_passphrase_title'),
      description:
        host.i18n?.t('settings.danger.change_passphrase_desc'),
      actionLabel: host.i18n?.t('settings.danger.change_passphrase_action'),
      onClick: handleChangePassphraseClick,
    },
    {
      key: 'logout',
      title: host.i18n?.t('settings.danger.logout_title'),
      description:
        host.i18n?.t('settings.danger.logout_desc'),
      actionLabel: host.i18n?.t('settings.danger.logout_action'),
      onClick: logout,
    },
    {
      key: 'global-logout',
      title: host.i18n?.t('settings.danger.global_logout_title'),
      description:
        host.i18n?.t('settings.danger.global_logout_desc'),
      actionLabel: host.i18n?.t('settings.danger.global_logout_action'),
      onClick: onGlobalLogout,
    },
  ];

  return (
    <div>
      <h3 style={{ margin: '0 0 4px', fontSize: '15px', fontWeight: 600, color: dangerColor }}>
        {host.i18n?.t('settings.danger_zone_title') || 'Danger Zone'}
      </h3>
      <p
        style={{
          margin: '0 0 8px',
          fontSize: '13px',
          color: 'var(--color-muted-foreground, #64748b)',
        }}
      >
        {host.i18n?.t('settings.danger_zone_desc') ||
          'Ces actions ont un impact important sur votre compte.'}
      </p>

      <div
        style={{
          ...card,
          padding: 0,
          overflow: 'hidden',
          borderColor: `color-mix(in srgb, ${dangerColor} 35%, transparent)`,
        }}
      >
        {rows.map((row, index) => (
          <div
            key={row.key}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              padding: '12px 16px',
              borderBottom:
                index < rows.length - 1
                  ? '1px solid var(--color-border, #e2e8f0)'
                  : 'none',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: 1, minWidth: '180px' }}>
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-foreground)' }}>
                {row.title}
              </span>
              <span
                style={{
                  fontSize: '12px',
                  color: 'var(--color-muted-foreground, #64748b)',
                }}
              >
                {row.description}
              </span>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={row.onClick}
              style={{
                ...btn,
                color: dangerColor,
                borderColor: `color-mix(in srgb, ${dangerColor} 40%, transparent)`,
                background: `color-mix(in srgb, ${dangerColor} 8%, transparent)`,
              }}
            >
              {row.actionLabel}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}