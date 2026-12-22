import { useEffect, useState } from 'react';
import { api, errorText } from './api';

// GET beim Anzeigen; reload() lädt neu und lässt die alten Daten solange stehen
export function useLoad<T>(path: string) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();

  useEffect(() => {
    let active = true;
    api<T>(path).then(
      (data) => active && setResult({ path, data }),
      (error: unknown) => active && setResult({ path, error: errorText(error) })
    );
    return () => {
      active = false;
    };
  }, [path, version]);

  const current = result?.path === path ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    reload: () => setVersion((value) => value + 1),
  };
}

// Schreibende Aktion: sperrt währenddessen und merkt sich die Fehlermeldung
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, setError, run };
}
