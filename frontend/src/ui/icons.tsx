import type { ReactNode } from 'react';
import type { Role } from '../lib/types.ts';

const stroke = (children: ReactNode) =>
  function Icon() {
    return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
  };

export const HomeIcon = stroke(<><path d="M3 10.5 12 3l9 7.500" /><path d="M5.500 9.500V21h13V9.500" /></>);
export const CalendarIcon = stroke(<><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></>);
export const ClockIcon = stroke(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.500 2" /></>);
export const UserIcon = stroke(<><circle cx="12" cy="8" r="4" /><path d="M4.500 21c1-4.200 4-6 7.500-6s6.500 1.800 7.500 6" /></>);
export const ShieldIcon = stroke(<><path d="M12 3 5 6v5c0 4.600 2.900 8.300 7 10 4.100-1.700 7-5.400 7-10V6l-7-3Z" /></>);
export const SlidersIcon = stroke(<><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>);
export const CopyIcon = stroke(<><rect x="9" y="9" width="11" height="11" rx="2.500" /><path d="M5 15V6.500A2.500 2.500 0 0 1 7.500 4H15" /></>);
export const CheckIcon = stroke(<path d="m5 12.500 4.500 4.500L19 7" />);
export const CloseIcon = stroke(<path d="M6 6l12 12M18 6 6 18" />);
export const LeftIcon = stroke(<path d="m15 5-7 7 7 7" />);
export const RightIcon = stroke(<path d="m9 5 7 7-7 7" />);
export const LinkIcon = stroke(<><path d="M10 14a4 4 0 0 0 6 .400l3-3a4 4 0 0 0-5.700-5.700l-1.500 1.500" /><path d="M14 10a4 4 0 0 0-6-.400l-3 3a4 4 0 0 0 5.700 5.700l1.500-1.500" /></>);
export const SearchIcon = stroke(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.500-3.500" /></>);
export const PlusIcon = stroke(<path d="M12 5v14M5 12h14" />);
export const AlertIcon = stroke(<><path d="M12 4 2.800 20h18.400L12 4Z" /><path d="M12 10v4M12 17.200v.100" /></>);

const STAR = 'M12 1.5c1 5.6 4.9 9.5 10.5 10.5-5.600 1-9.500 4.900-10.500 10.500C11 16.9 7.100 13 1.500 12 7.100 11 11 7.1 12 1.500Z';

/** The brand's four-point star. */
export const Star = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={STAR} /></svg>;

/** Each role has its own shape, so color is never the only difference. */
const ROLE_SHAPES: Record<Role, string> = {
  // A broad shield.
  vanguard: 'M12 2 21 6v6c0 5-3.700 8.500-9 10-5.300-1.500-9-5-9-10V6l9-4Z',
  // A sharp strike.
  duelist: STAR,
  // A cross.
  strategist: 'M9 2.500h6V9h6.500v6H15v6.500H9V15H2.500V9H9V2.500Z'
};

export function RoleGlyph({ role, title }: { role: Role; title?: string }) {
  return <svg className="role-glyph" data-role={role} viewBox="0 0 24 24"
    role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
    <path d={ROLE_SHAPES[role]} />
  </svg>;
}
