/**
 * Solo para componentes cliente.
 * Unico punto de entrada a SweetAlert2 (nunca alert/confirm/prompt nativos).
 * Se importa dinamicamente para no cargarlo en el bundle inicial.
 * Iconos: SVG de Lucide via iconHtml (docs/diseno/03-iconos.md).
 *
 * SEGURIDAD (XSS): en SweetAlert2 `title`, `html`, `footer` y `*ButtonText` se insertan como HTML.
 * Aqui el titulo SIEMPRE va por `titleText` y el cuerpo por `text` (textContent): pueden llevar
 * datos del usuario (p.ej. nombre de categoria). Los textos de botones deben ser constantes.
 */

const ICONS = {
  // Paths de Lucide (ISC): triangle-alert, octagon-alert, circle-check, info.
  warning:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  danger:
    '<path d="M12 16h.01"/><path d="M12 8v4"/><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"/>',
  success: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
} as const;

export type IconName = keyof typeof ICONS;

function iconHtml(name: IconName): string {
  return `<svg class="app-swal-icon app-swal-icon--${name}" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

const customClass = {
  popup: 'app-swal-popup',
  title: 'app-swal-title',
  htmlContainer: 'app-swal-text',
  icon: 'app-swal-iconbox',
  actions: 'app-swal-actions',
  confirmButton: 'app-btn app-btn--primary',
  denyButton: 'app-btn app-btn--danger',
  cancelButton: 'app-btn app-btn--secondary',
  input: 'app-swal-input',
  validationMessage: 'app-swal-validation',
};

async function swal() {
  const mod = await import('sweetalert2');
  return mod.default;
}

/**
 * Un <dialog> modal abierto vive en el "top layer": nada en body puede quedar encima,
 * ni con z-index. Si hay uno abierto, SweetAlert2 se monta dentro de el.
 */
function modalTarget(): HTMLElement {
  return document.querySelector<HTMLDialogElement>('dialog[open]') ?? document.body;
}

/** Confirmacion. Con `danger`, el foco inicial queda en Cancelar y el boton peligroso a la derecha. */
export async function appConfirm(
  title: string,
  text: string,
  opts: { danger?: boolean; confirmText?: string; cancelText?: string } = {},
): Promise<boolean> {
  const Swal = await swal();
  const result = await Swal.fire({
    target: modalTarget(),
    titleText: title,
    text,
    iconHtml: iconHtml(opts.danger ? 'danger' : 'warning'),
    showCancelButton: true,
    confirmButtonText: opts.confirmText ?? (opts.danger ? 'Borrar' : 'Aceptar'),
    cancelButtonText: opts.cancelText ?? 'Cancelar',
    reverseButtons: false,
    focusCancel: Boolean(opts.danger),
    returnFocus: true,
    buttonsStyling: false,
    customClass: {
      ...customClass,
      confirmButton: opts.danger ? 'app-btn app-btn--danger' : customClass.confirmButton,
    },
  });
  return result.isConfirmed;
}

export async function appAlert(title: string, text: string, icon: IconName = 'info'): Promise<void> {
  const Swal = await swal();
  await Swal.fire({
    target: modalTarget(),
    titleText: title,
    text,
    iconHtml: iconHtml(icon),
    confirmButtonText: 'Entendido',
    buttonsStyling: false,
    returnFocus: true,
    customClass,
  });
}

/** Toast superior (respeta safe-area via CSS .app-swal-toast). */
export async function appToast(title: string, icon: IconName = 'success'): Promise<void> {
  const Swal = await swal();
  await Swal.fire({
    toast: true,
    position: 'top',
    timer: 2500,
    timerProgressBar: false,
    showConfirmButton: false,
    titleText: title,
    iconHtml: iconHtml(icon),
    customClass: {
      popup: 'app-swal-popup app-swal-toast',
      title: 'app-swal-title',
      icon: 'app-swal-iconbox app-swal-iconbox--toast',
    },
  });
}

/**
 * Toast con accion "Deshacer" (5 s, se pausa al pasar el puntero o enfocar el boton).
 * Resuelve true si la persona toco "Deshacer". aria-live lo anuncia SweetAlert2 (role=status).
 */
export async function appUndoToast(title: string, icon: IconName = 'success', undoText = 'Deshacer'): Promise<boolean> {
  const Swal = await swal();
  const result = await Swal.fire({
    toast: true,
    position: 'top',
    timer: 5000,
    timerProgressBar: true,
    showConfirmButton: true,
    confirmButtonText: undoText,
    buttonsStyling: false,
    titleText: title,
    iconHtml: iconHtml(icon),
    didOpen: (toast) => {
      toast.addEventListener('mouseenter', Swal.stopTimer);
      toast.addEventListener('mouseleave', Swal.resumeTimer);
      toast.addEventListener('focusin', Swal.stopTimer);
      toast.addEventListener('focusout', Swal.resumeTimer);
    },
    customClass: {
      popup: 'app-swal-popup app-swal-toast app-swal-toast--undo',
      title: 'app-swal-title',
      icon: 'app-swal-iconbox app-swal-iconbox--toast',
      confirmButton: 'app-btn app-btn--secondary',
    },
  });
  return result.isConfirmed;
}
