import i18n from '../i18n';

/* moved to COMMENTS.md (was line 3) */
export function activeLocale(): string {
  return i18n.language || i18n.resolvedLanguage || 'en';
}

// toLocaleTimeString/toLocaleDateString build a new Intl.DateTimeFormat on every call; the guide
// formats two times per programme block on every render (window resize re-renders all of them).
// Cached formatters with the same defaults those two methods add give the same strings.
const TIME_FIELDS = ['dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits'] as const;
const DATE_FIELDS = ['weekday', 'year', 'month', 'day'] as const;
const formatters = new Map<string, Intl.DateTimeFormat>();

function cachedFormatter(kind: 'time' | 'date', locale: string, date: Date, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  // A formatter keeps the system timezone it was built in, so the offset is part of the key.
  const key = `${kind}|${locale}|${date.getTimezoneOffset()}|${options ? JSON.stringify(options) : ''}`;
  let f = formatters.get(key);
  if (!f) {
    // Same errors as the native method (dateStyle in a time call, timeStyle in a date call throw).
    if (kind === 'time') new Date(0).toLocaleTimeString(locale, options);
    else new Date(0).toLocaleDateString(locale, options);
    const o: Intl.DateTimeFormatOptions & Record<string, unknown> = { ...options };
    const fields = kind === 'time' ? TIME_FIELDS : DATE_FIELDS;
    const hasStyle = o.dateStyle !== undefined || o.timeStyle !== undefined;
    if (!hasStyle && !fields.some((k) => o[k] !== undefined)) {
      if (kind === 'time') Object.assign(o, { hour: 'numeric', minute: 'numeric', second: 'numeric' });
      else Object.assign(o, { year: 'numeric', month: 'numeric', day: 'numeric' });
    }
    f = new Intl.DateTimeFormat(locale, o);
    if (formatters.size > 200) formatters.clear();
    formatters.set(key, f);
  }
  return f;
}

/** toLocaleTimeString bound to the active UI language. */
export function formatTime(date: Date, options?: Intl.DateTimeFormatOptions): string {
  if (Number.isNaN(date.getTime())) return date.toLocaleTimeString(activeLocale(), options);
  return cachedFormatter('time', activeLocale(), date, options).format(date);
}

/** toLocaleDateString bound to the active UI language. */
export function formatDate(date: Date, options?: Intl.DateTimeFormatOptions): string {
  if (Number.isNaN(date.getTime())) return date.toLocaleDateString(activeLocale(), options);
  return cachedFormatter('date', activeLocale(), date, options).format(date);
}
