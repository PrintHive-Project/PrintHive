export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('de-AT', { dateStyle: 'medium', timeStyle: 'short' });

export const formatNumber = (value: number) =>
  value.toLocaleString('de-AT', { maximumFractionDigits: 2 });
