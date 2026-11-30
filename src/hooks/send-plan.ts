import { emailsOf } from '../util.ts';

export interface VisibleGroup {
  to: any[];
  cc: any[];
  envelope: string[];
}

export interface BccCopy {
  email: string;
  key?: string;
}

export interface DeliveryPlan {
  visiblePgp: (VisibleGroup & { keys: string[] }) | null;
  visibleClear: VisibleGroup | null;
  bcc: BccCopy[];
}

const listOf = (input: any): any[] => (input == null ? [] : Array.isArray(input) ? input : [input]);

function keepOnly(list: any, allowed: Set<string>): any[] {
  return listOf(list).filter((item) => emailsOf(item).some((email) => allowed.has(email)));
}

function visibleGroup(to: any, cc: any, emails: string[], filter: boolean): VisibleGroup {
  if (!filter) return { to: listOf(to), cc: listOf(cc), envelope: emails };
  const allowed = new Set(emails);
  let groupTo = keepOnly(to, allowed);
  let groupCc = keepOnly(cc, allowed);
  if (groupTo.length === 0) {
    groupTo = groupCc;
    groupCc = [];
  }
  return { to: groupTo, cc: groupCc, envelope: emails };
}

const normEmail = (email: string): string => email.trim().toLowerCase();

export function planDeliveries(input: {
  to: any;
  cc: any;
  bcc: any;
  encrypt: boolean;
  foundKeys: Record<string, string>;
}): DeliveryPlan {
  const { to, cc, bcc, encrypt, foundKeys } = input;

  const visible = [...new Set([...emailsOf(listOf(to)), ...emailsOf(listOf(cc))].map(normEmail).filter(Boolean))];
  const visibleSet = new Set(visible);
  const bccOnly = [...new Set(emailsOf(listOf(bcc)).map(normEmail).filter(Boolean))].filter((email) => !visibleSet.has(email));

  const keyOf = (email: string) => (encrypt ? foundKeys[normEmail(email)] : undefined);

  const pgpEmails = visible.filter((email) => keyOf(email));
  const clearEmails = visible.filter((email) => !keyOf(email));
  const mixed = pgpEmails.length > 0 && clearEmails.length > 0;

  return {
    visiblePgp: pgpEmails.length > 0
      ? { ...visibleGroup(to, cc, pgpEmails, mixed), keys: pgpEmails.map((email) => foundKeys[normEmail(email)]) }
      : null,
    visibleClear: clearEmails.length > 0 ? visibleGroup(to, cc, clearEmails, mixed) : null,
    bcc: bccOnly.map((email) => {
      const key = keyOf(email);
      return key ? { email, key } : { email };
    }),
  };
}