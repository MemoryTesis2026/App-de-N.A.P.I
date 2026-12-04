import React from 'react';
import { useTheme } from '../../context/ThemeContext';
import { Sun, Settings } from 'lucide-react';

/**
 * Controles circulares de Modo Claro/Oscuro y Configuración de Accesibilidad / Daltonismo.
 * Ambos botones comparten el mismo tamaño ergonómico, alto contraste y alineación para pantallas móviles.
 */
export const ThemeToggleCircle = ({ className = '', size = 'md' }) => {
  const { theme, toggleTheme, openAccessibilityModal, colorBlindness } = useTheme();
  const isDark = theme === 'dark';

  const sizeClasses =
    size === 'sm'
      ? 'w-9 h-9'
      : size === 'lg'
        ? 'w-11 h-11'
        : 'w-10 h-10';

  const iconSize = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  const buttonBaseClasses = `${sizeClasses} rounded-full flex items-center justify-center transition-all duration-200 active:scale-90 shadow-md border ${
    isDark
      ? 'bg-[#162032] border-slate-600 text-white hover:bg-slate-800 hover:border-slate-500'
      : 'bg-white border-white/80 text-[#0f2942] hover:bg-slate-100'
  }`;

  return (
    <div className={`relative inline-flex items-center gap-2 ${className}`}>
      {/* Botón Circular Alternar Modo Claro / Oscuro */}
      <button
        type="button"
        onClick={toggleTheme}
        onContextMenu={(e) => {
          e.preventDefault();
          openAccessibilityModal();
        }}
        title={`Cambiar a modo ${isDark ? 'claro' : 'oscuro'}`}
        aria-label="Alternar modo claro u oscuro"
        className={buttonBaseClasses}
      >
        {isDark ? (
          <Sun className={`${iconSize} text-amber-300 animate-in spin-in-180 duration-200`} />
        ) : (
          <div className={`${iconSize} rounded-full border-2 border-[#0f2942] overflow-hidden flex`}>
            <span className="w-1/2 h-full bg-[#0f2942]" />
            <span className="w-1/2 h-full bg-transparent" />
          </div>
        )}
      </button>

      {/* Botón Circular de Configuración / Daltonismo con el mismo tamaño y contraste */}
      <button
        type="button"
        onClick={openAccessibilityModal}
        title="Opciones de Color y Accesibilidad (Daltonismo)"
        aria-label="Abrir opciones de Color y Accesibilidad"
        className={`${buttonBaseClasses} relative`}
      >
        <Settings className={`${iconSize} ${isDark ? 'text-blue-300' : 'text-[#0f2942]'}`} />
        {colorBlindness && colorBlindness !== 'none' && (
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-blue-500 border-2 border-white dark:border-[#0f172a]" />
        )}
      </button>
    </div>
  );
};
