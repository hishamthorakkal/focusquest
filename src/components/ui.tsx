import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

const bigControl =
  'flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl px-6 py-4 text-xl font-bold shadow-sm';
const variants = {
  primary: 'bg-primary text-primary-ink',
  secondary: 'border-2 border-primary bg-white text-ink',
};
type Variant = keyof typeof variants;

export function BigLink({
  to,
  children,
  variant = 'primary',
  state,
}: {
  to: string;
  children: ReactNode;
  variant?: Variant;
  state?: unknown;
}) {
  return (
    <Link to={to} state={state} className={`${bigControl} ${variants[variant]}`}>
      {children}
    </Link>
  );
}

export function BigButton({
  onClick,
  children,
  variant = 'primary',
  pressed,
}: {
  onClick: () => void;
  children: ReactNode;
  variant?: Variant;
  pressed?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={pressed} className={`${bigControl} ${variants[variant]}`}>
      {children}
    </button>
  );
}

// Moves focus to the page heading on each screen so screen reader users hear where they are.
export function PageTitle({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h1 ref={ref} tabIndex={-1} className="text-3xl font-bold outline-none">
      {children}
    </h1>
  );
}

export function DemoBanner() {
  const { t } = useTranslation();
  return (
    <header className="bg-accent px-4 py-2 text-center text-sm font-semibold print:hidden">
      <p>{t('demo.banner')}</p>
    </header>
  );
}

export function Page({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-4 py-6">{children}</main>;
}
