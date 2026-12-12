/** What state an account is in: 'disabled' (switched off), 'ok' (the last test worked), 'needs_reconnect' (sign in again), or 'unknown' (never tested). */
export const accountState = (account) => (account.disabled ? 'disabled' : ['ok', 'needs_reconnect'].includes(account.status) ? account.status : 'unknown');
