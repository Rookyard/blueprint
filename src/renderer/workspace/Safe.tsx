/** Keeps one broken screen from taking the rest of the app with it. */
import { ArrowClockwise, Copy } from '@phosphor-icons/react';
import { Component, type ErrorInfo, type ReactNode, Suspense } from 'react';
import { PRODUCT } from '../../shared';
import { useProject } from '../state/project';
import { Button, toast } from '../ui';
import css from './Safe.module.css';

interface Props {
  /** What the person calls it: "Timeline", "steep.ts". */
  name: string;
  children: ReactNode;
  /** Something else to offer, such as closing the tab. */
  onClose?: () => void;
}
interface State {
  error: Error | null;
  where: string;
}

/** A wire that came apart. */
const ART = ['+------+       +------+', '|      o--   --o      |', '+------+       +------+'].join('\n');

export class Safe extends Component<Props, State> {
  override state: State = { error: null, where: '' };
  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.name}] stopped working`, error);
    this.setState({ where: info.componentStack ?? '' });
  }
  private details(): string {
    const { error, where } = this.state;
    const { version, platform } = useProject.getState().app;
    return [
      `${PRODUCT.name} ${version} on ${platform}`,
      `Screen: ${this.props.name}`,
      `${error?.name}: ${error?.message}`,
      error?.stack ?? '',
      `In:${where}`,
    ].join('\n');
  }
  override render() {
    const { error } = this.state;
    // Some screens arrive a moment after the app does. See `later.tsx`.
    if (!error) return <Suspense fallback={null}>{this.props.children}</Suspense>;
    const { name, onClose } = this.props;
    return (
      <div className={css.trouble} role="alert">
        <pre aria-hidden="true">{ART}</pre>
        <h2>{name} stopped working</h2>
        <p>The rest of the app is fine, and nothing you saved is affected. This is what went wrong:</p>
        <p className={`${css.message} code selectable`}>{error.message || error.name}</p>
        <div>
          <Button look="primary" icon={ArrowClockwise} onClick={() => this.setState({ error: null })}>
            Try again
          </Button>
          <Button
            icon={Copy}
            onClick={() =>
              navigator.clipboard.writeText(this.details()).then(
                () => toast('Copied the details.'),
                () => toast("The details couldn't be copied.", { tone: 'problem' }),
              )
            }
          >
            Copy details
          </Button>
          {onClose && (
            <Button look="quiet" onClick={onClose}>
              Close it
            </Button>
          )}
        </div>
      </div>
    );
  }
}
