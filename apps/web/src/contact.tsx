import { Mail } from "lucide-react";

/** Where people can reach Unpair. The same row ends the swap page, /how and /leave-kucoin-xmr. */
export const CONTACT_EMAIL = "hi@unpair.xyz";
export const CONTACT_X = "https://x.com/Unpairxyz";
export const CONTACT_GITHUB = "https://github.com/unpairxyz/unpair";

/** The X logo. lucide has no brand icons, so it is a plain path in the text colour. */
function XLogo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

/** The GitHub mark. lucide has no brand icons, so it is a plain path in the text colour. */
function GithubLogo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-1.96c-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.68.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

/** A quiet row of contact links: email, X and GitHub. Each link has a name for screen readers and a tooltip. */
export function ContactRow() {
  const ext = { target: "_blank", rel: "noopener noreferrer" } as const;
  return (
    <footer className="contact" aria-label="Contact">
      <a className="contact-a" href={`mailto:${CONTACT_EMAIL}`} aria-label={`Email ${CONTACT_EMAIL}`} title={`Email ${CONTACT_EMAIL}`}>
        <Mail size={16} aria-hidden="true" /><span>{CONTACT_EMAIL}</span>
      </a>
      <a className="contact-a" href={CONTACT_X} {...ext} aria-label="Unpair on X" title="Unpair on X">
        <XLogo size={14} /><span>Unpairxyz</span>
      </a>
      <a className="contact-a" href={CONTACT_GITHUB} {...ext} aria-label="Unpair on GitHub" title="Unpair on GitHub">
        <GithubLogo size={16} /><span>GitHub</span>
      </a>
    </footer>
  );
}
