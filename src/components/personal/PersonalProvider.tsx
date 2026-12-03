'use client';

import { createContext, useContext } from 'react';

const PersonalContext = createContext(false);

/**
 * Modo Personal (v0.2): la pareja tiene UN solo miembro activo. Los componentes cliente ocultan lo que solo tiene
 * sentido entre dos (quién pagó, gastos compartidos, reparto). El valor sale de la sesion validada en servidor.
 */
export function PersonalProvider({ isPersonal, children }: { isPersonal: boolean; children: React.ReactNode }) {
  return <PersonalContext.Provider value={isPersonal}>{children}</PersonalContext.Provider>;
}

export function usePersonal(): boolean {
  return useContext(PersonalContext);
}
