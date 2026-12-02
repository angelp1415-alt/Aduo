/**
 * Marca Aduo (la "A" abierta con el circulo coral/dorado), redibujada del Brand Kit v1.0 de Figma
 * (public/brand/aduo-mark.svg). Las patas usan `currentColor` (indigo en claro, blanco en oscuro via .aduo-mark);
 * el circulo conserva sus colores de marca: coral #FF6B57 (Pareja A) y dorado #FFB84D (Pareja B).
 * Decorativa por defecto (aria-hidden): el nombre "Aduo" va como texto al lado.
 */
export function AduoMark({ size = 32, className = 'aduo-mark' }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="2 2 81 78"
      width={size}
      height={(size * 78) / 81}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9 73 L43 9 L76 73" fill="none" stroke="currentColor" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M41 46 A13 13 0 0 0 41 72 Z" fill="#FF6B57" />
      <path d="M43 46 A13 13 0 0 1 43 72 Z" fill="#FFB84D" />
    </svg>
  );
}

/** Logo horizontal: marca + nombre "Aduo" (Sora Bold, como en el Brand Kit). */
export function AduoLogo({ markSize = 44 }: { markSize?: number }) {
  return (
    <span className="aduo-logo">
      <AduoMark size={markSize} />
      <span className="aduo-wordmark">Aduo</span>
    </span>
  );
}
