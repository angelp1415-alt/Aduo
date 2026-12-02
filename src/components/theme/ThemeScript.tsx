import { THEME_STORAGE_KEY } from './theme';

/**
 * Aplica el tema guardado ANTES del primer pintado (evita parpadeo claro/oscuro).
 * Script inline estatico: no interpola datos del usuario.
 */
const script = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t)}}catch(e){}})();`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
