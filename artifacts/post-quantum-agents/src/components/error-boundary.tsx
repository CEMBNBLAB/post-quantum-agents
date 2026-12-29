import {
  Component,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { useLang } from '@/lib/i18n';

export interface ErrorFallbackProps {
  error: Error;
  resetError: () => void;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  FallbackComponent?: ComponentType<ErrorFallbackProps>;
  /** Changing this clears a caught error. Pass the route to recover on navigation. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
}

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  if (typeof value === 'string') {
    return new Error(value);
  }
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}

function DefaultFallback({ error, resetError }: ErrorFallbackProps) {
  const { t } = useLang();
  return (
    <section className="wrap py-24" role="alert">
      <h1 className="display text-4xl sm:text-6xl">{t('A thread snapped.', 'Bir ip koptu.', '一根线断了。')}</h1>
      <p className="mt-5 max-w-[50ch] text-lg leading-relaxed">
        {t('This page hit an error. The rest of the site still works.', 'Bu sayfada bir hata oluştu. Sitenin geri kalanı çalışıyor.', '此页面发生错误。网站其他部分仍正常运行。')}
      </p>
      {/* Dev only: messages can carry internals. */}
      {import.meta.env.DEV ? (
        <pre className="mono mt-6 overflow-x-auto bg-ink p-4 text-sm text-paper">{error.message || String(error)}</pre>
      ) : null}
      <button type="button" onClick={resetError} className="btn btn-ink mt-8" data-testid="button-retry">
        {t('Try again', 'Yeniden dene', '重试')}
      </button>
    </section>
  );
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: toError(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(
      'ErrorBoundary caught an error:',
      toError(error),
      info.componentStack,
    );
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.error !== null &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.resetError();
    }
  }

  resetError = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) {
      return this.props.children;
    }
    const Fallback = this.props.FallbackComponent ?? DefaultFallback;
    return <Fallback error={error} resetError={this.resetError} />;
  }
}
