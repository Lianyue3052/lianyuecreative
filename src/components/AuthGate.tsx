interface AuthGateProps {
  signingIn: boolean;
  errorMessage: string | null;
  onContinueWithGoogle: () => void;
}

export function AuthGate({
  signingIn,
  errorMessage,
  onContinueWithGoogle,
}: AuthGateProps) {
  return (
    <div className="min-h-dvh w-full flex items-center justify-center px-6 py-12 bg-[var(--bg-page)] text-[var(--text-primary)]">
      <div className="w-full max-w-[340px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-7 py-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-[20px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
            Atelier Board
          </h1>
          <p className="text-[13px] leading-[1.5] text-[var(--text-secondary)]">
            Sign in to sync your studio across devices and keep an offline copy on this browser.
          </p>
        </div>

        <button
          type="button"
          onClick={onContinueWithGoogle}
          disabled={signingIn}
          className="w-full px-4 py-2.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
        >
          {signingIn ? 'Opening Google...' : 'Continue with Google'}
        </button>

        {errorMessage && (
          <p
            role="alert"
            className="text-[12px] leading-[1.5] text-[var(--text-secondary)] border-t border-[var(--border-hairline)] pt-3"
          >
            {errorMessage}
          </p>
        )}
      </div>
    </div>
  );
}
