import { useEffect, useRef } from 'react';

/**
 * Permite cerrar un modal abierto con el botón/gesto "Atrás" del celular
 * sin salir de la pantalla actual.
 */
export function useModalBackHandler(isOpen, onClose) {
  const onCloseRef = useRef(onClose);
  const pushedRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    if (!isOpen) {
      if (pushedRef.current) {
        pushedRef.current = false;
        if (window.history.state?.__comunaModal) {
          window.history.back();
        }
      }
      return undefined;
    }

    const modalToken = `modal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    window.history.pushState(
      { ...(window.history.state || {}), __comunaModal: modalToken },
      ''
    );
    pushedRef.current = true;

    const handlePopState = () => {
      if (!pushedRef.current) return;
      pushedRef.current = false;
      onCloseRef.current?.();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isOpen]);
}
