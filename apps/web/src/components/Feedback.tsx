export function ErrorText({ children }: { children?: string }) {
  return children ? (
    <p className="error" role="alert">
      {children}
    </p>
  ) : null;
}

export function Loading() {
  return <p role="status">Lädt ...</p>;
}
