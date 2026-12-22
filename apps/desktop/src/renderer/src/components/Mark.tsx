import logoDark from '../assets/logo-dark.png';
import logoLight from '../assets/logo-light.png';
import markDark from '../assets/mark-dark.png';
import markLight from '../assets/mark-light.png';
import wordmarkDark from '../assets/wordmark-dark.png';
import wordmarkLight from '../assets/wordmark-light.png';

/** The dark versions show whenever MailNest is dark, by choice in Settings or by following Windows, like the colours. */
const DARK = '(prefers-color-scheme: dark)';

function Themed({ light, dark, alt, className }: { light: string; dark: string; alt: string; className: string }) {
  return (
    <picture>
      <source media={DARK} srcSet={dark} />
      <img className={className} src={light} alt={alt} draggable={false} />
    </picture>
  );
}

/** MailNest's envelope mark alone. Decorative: the name always appears next to it. */
export const Mark = ({ className = 'brand-mark' }: { className?: string }) => <Themed light={markLight} dark={markDark} alt="" className={className} />;

/** The name, set in the logo's own lettering. */
export const Wordmark = ({ className = 'brand-name' }: { className?: string }) => <Themed light={wordmarkLight} dark={wordmarkDark} alt="MailNest" className={className} />;

/** Mark above name, for screens with room. */
export const Logo = ({ className = 'logo' }: { className?: string }) => <Themed light={logoLight} dark={logoDark} alt="MailNest" className={className} />;
