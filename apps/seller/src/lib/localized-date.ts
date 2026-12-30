export { formatCalendarDate } from "@avenick/utils";

export function formatMonth(value: Date, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}
