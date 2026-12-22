import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 18, children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export function FolderOpenIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 8.2V6.4a1.9 1.9 0 0 1 1.9-1.9h4l2 2.1h7.2a1.9 1.9 0 0 1 1.9 1.9v1.1" />
      <path d="M4.3 9.6h16.3a1 1 0 0 1 .96 1.28l-2 6.7a2 2 0 0 1-1.91 1.42H5.2a1.9 1.9 0 0 1-1.82-2.43l1.36-5.4a1.7 1.7 0 0 1 1.65-1.27Z" />
    </Icon>
  );
}

export function PanelLeftIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.2" y="4.2" width="17.6" height="15.6" rx="2.4" />
      <path d="M9.4 4.4v15.2" />
      <path d="M5.9 8.2h1.3M5.9 11.2h1.3" />
    </Icon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5.2v13.6M5.2 12h13.6" />
    </Icon>
  );
}

export function MinusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5.2 12h13.6" />
    </Icon>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 7h15M9.5 7V5.3a1.3 1.3 0 0 1 1.3-1.3h2.4a1.3 1.3 0 0 1 1.3 1.3V7" />
      <path d="M6.5 7l.8 11.2a1.8 1.8 0 0 0 1.8 1.7h5.8a1.8 1.8 0 0 0 1.8-1.7L17.5 7" />
      <path d="M10.2 10.7v5.6M13.8 10.7v5.6" />
    </Icon>
  );
}

export function ShieldCheckIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.2 5 6v5.2c0 4.2 2.7 7.6 7 9.6 4.3-2 7-5.4 7-9.6V6l-7-2.8Z" />
      <path d="m9 11.9 2.1 2.1 3.9-4" />
    </Icon>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m5.2 12.4 4.4 4.4 9.2-9.4" />
    </Icon>
  );
}

export function XIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m6.2 6.2 11.6 11.6M17.8 6.2 6.2 17.8" />
    </Icon>
  );
}

export function FileTextIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6.3 3.5h7.5l4.4 4.4v11.5a1.6 1.6 0 0 1-1.6 1.6H6.3a1.6 1.6 0 0 1-1.6-1.6V5.1a1.6 1.6 0 0 1 1.6-1.6Z" />
      <path d="M13.6 3.7v4.4H18" />
      <path d="M8.3 12.2h6.4M8.3 15.6h4.5" />
    </Icon>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4.2 3.4 19.1h17.2L12 4.2Z" />
      <path d="M12 9.6v4.6M12 16.7v.2" />
    </Icon>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 11v5M12 7.9v.2" />
    </Icon>
  );
}

export function FitWidthIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 5.2v13.6M20 5.2v13.6" />
      <path d="M7.4 12h9.2M9.8 9.4 7.2 12l2.6 2.6M14.2 9.4 16.8 12l-2.6 2.6" />
    </Icon>
  );
}

export function BookmarkIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6.5 4.4a1.6 1.6 0 0 1 1.6-1.6h7.8a1.6 1.6 0 0 1 1.6 1.6v16.2L12 17.2l-5.5 3.4V4.4Z" />
    </Icon>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="5" y="10.2" width="14" height="10" rx="2.2" />
      <path d="M8.2 10V7.6a3.8 3.8 0 0 1 7.6 0V10" />
      <path d="M12 14.2v2.3" />
    </Icon>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19 12H5M10.6 6.4 5 12l5.6 5.6" />
    </Icon>
  );
}

export function UploadIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 15.8V4.4M7.6 8.8 12 4.4l4.4 4.4" />
      <path d="M4.5 14.6v3.2a1.8 1.8 0 0 0 1.8 1.8h11.4a1.8 1.8 0 0 0 1.8-1.8v-3.2" />
    </Icon>
  );
}

export function SparkleIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.6c.6 4.6 2 6 6.6 6.6-4.6.6-6 2-6.6 6.6-.6-4.6-2-6-6.6-6.6 4.6-.6 6-2 6.6-6.6Z" />
      <path d="M18.2 15.5c.25 1.9.85 2.5 2.75 2.75-1.9.25-2.5.85-2.75 2.75-.25-1.9-.85-2.5-2.75-2.75 1.9-.25 2.5-.85 2.75-2.75Z" />
    </Icon>
  );
}

export function ScanTextIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.4 8.6V6.2a1.8 1.8 0 0 1 1.8-1.8h2.4M15.4 4.4h2.4a1.8 1.8 0 0 1 1.8 1.8v2.4M19.6 15.4v2.4a1.8 1.8 0 0 1-1.8 1.8h-2.4M8.6 19.6H6.2a1.8 1.8 0 0 1-1.8-1.8v-2.4" />
      <path d="M8 9.2h8M8 12h5.6M8 14.8h8" />
    </Icon>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19.2 8.4A8 8 0 1 0 20 12" />
      <path d="M19.5 4.2v4.4H15" />
    </Icon>
  );
}

export function BookOpenIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 6.6c-1.7-1.4-4.3-1.9-8-1.6v12.4c3.7-.3 6.3.2 8 1.6 1.7-1.4 4.3-1.9 8-1.6V5c-3.7-.3-6.3.2-8 1.6Z" />
      <path d="M12 6.6V19" />
    </Icon>
  );
}

export function GearIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.3 13.6a7.7 7.7 0 0 0 0-3.2l1.7-1.2-1.9-3.3-2 .8a7.8 7.8 0 0 0-2.7-1.6L14 2.9h-4l-.4 2.2a7.8 7.8 0 0 0-2.7 1.6l-2-.8L3 9.2l1.7 1.2a7.7 7.7 0 0 0 0 3.2L3 14.8l1.9 3.3 2-.8a7.8 7.8 0 0 0 2.7 1.6l.4 2.2h4l.4-2.2a7.8 7.8 0 0 0 2.7-1.6l2 .8 1.9-3.3-1.7-1.2Z" />
    </Icon>
  );
}

export function PaletteIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.4a8.6 8.6 0 1 0 0 17.2c1.2 0 2-.8 2-1.8 0-.6-.3-1-.5-1.4-.2-.3-.4-.7-.4-1.1 0-1 .8-1.8 1.8-1.8h1.9a3.8 3.8 0 0 0 3.8-3.8c0-4.1-3.9-7.3-8.6-7.3Z" />
      <circle cx="7.9" cy="11.2" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="10.2" cy="7.7" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="14.3" cy="7.9" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="16.8" cy="10.7" r="0.9" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m6.5 9.4 5.5 5.4 5.5-5.4" />
    </Icon>
  );
}

export function SendIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M20.4 4.2 3.8 10.6c-.7.3-.7 1.2 0 1.5l6.1 2.2 2.2 6.1c.3.7 1.2.7 1.5 0l6.8-16.2Z" />
      <path d="m9.9 14.3 4.8-4.9" />
    </Icon>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M2.8 12S6.1 5.9 12 5.9 21.2 12 21.2 12 17.9 18.1 12 18.1 2.8 12 2.8 12Z" />
      <circle cx="12" cy="12" r="2.9" />
    </Icon>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.2 4.2 19.8 19.8" />
      <path d="M9.6 6.3A9.4 9.4 0 0 1 12 5.9c5.9 0 9.2 6.1 9.2 6.1a16.4 16.4 0 0 1-2.6 3.4" />
      <path d="M6.3 7.8A15.8 15.8 0 0 0 2.8 12S6.1 18.1 12 18.1a9 9 0 0 0 3.6-.7" />
      <path d="M10 10a2.9 2.9 0 0 0 4 4" />
    </Icon>
  );
}

export function KeyIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="8.1" cy="15.9" r="3.6" />
      <path d="m10.7 13.3 8.6-8.6M16.6 7.4l2.3 2.3M14.2 9.8l2.3 2.3" />
    </Icon>
  );
}

export function ExternalIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M13.4 4.8h5.8v5.8M19 5 10.8 13.2" />
      <path d="M18.4 13.6v4.3a1.8 1.8 0 0 1-1.8 1.8H6.1a1.8 1.8 0 0 1-1.8-1.8V7.5a1.8 1.8 0 0 1 1.8-1.8h4.3" />
    </Icon>
  );
}

export function LogoMark({ size = 38 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 38 38"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="38" height="38" rx="11" fill="#F6F0E6" />
      <path
        d="M11.5 8.4h9.2l5.3 5.3v15.9h-14.5V8.4Z"
        fill="#fffdf9"
        stroke="#18231e"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M20.7 8.4v5.3H26" stroke="#18231e" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="16.6" cy="22.1" r="2.9" fill="#E86134" />
      <path
        d="M16.6 25.6v3.1M16.6 18.5v-.1"
        stroke="#E86134"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
