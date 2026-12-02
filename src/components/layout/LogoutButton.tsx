'use client';

import { LogOut } from 'lucide-react';
import { appConfirm } from '@/lib/dialogs';
import { logoutAction } from '@/app/(auth)/actions';

export function LogoutButton() {
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label="Cerrar sesión"
      onClick={async () => {
        const ok = await appConfirm('¿Cerrar sesión?', 'Podrás volver a entrar con tu correo y contraseña.', {
          confirmText: 'Cerrar sesión',
        });
        if (ok) await logoutAction();
      }}
    >
      <LogOut size={22} aria-hidden="true" />
    </button>
  );
}
