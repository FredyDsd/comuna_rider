import { useEffect, useRef } from 'react';

const openModals = [];
let sentinelPushed = false;
let ignoreNextPop = false;
let listenerAttached = false;
let modalSeq = 0;

function handleGlobalPopState() {
  if (ignoreNextPop) {
    ignoreNextPop = false;
    return;
  }

  if (openModals.length === 0) {
    sentinelPushed = false;
    return;
  }

  const topModal = openModals.pop();

  if (openModals.length > 0 && typeof window !== 'undefined') {
    window.history.pushState(
      { ...(window.history.state || {}), __comunaModalLayer: true },
      ''
    );
    sentinelPushed = true;
  } else {
    sentinelPushed = false;
  }

  topModal?.onCloseRef?.current?.();
}

function ensurePopStateListener() {
  if (listenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleGlobalPopState);
  listenerAttached = true;
}

function removeFromStack(id) {
  const idx = openModals.findIndex((m) => m.id === id);
  if (idx !== -1) {
    openModals.splice(idx, 1);
  }
  queueMicrotask(() => {
    if (openModals.length === 0 && sentinelPushed && typeof window !== 'undefined') {
      sentinelPushed = false;
      if (window.history.state?.__comunaModalLayer) {
        ignoreNextPop = true;
        window.history.back();
      }
    }
  });
}

/**
 * Permite cerrar el modal/modo superior con el botón/gesto "Atrás" del celular
 * sin salir de la pantalla actual ni provocar cierres en cadena al encadenar modales.
 */
export function useModalBackHandler(isOpen, onClose) {
  const onCloseRef = useRef(onClose);
  const modalIdRef = useRef(null);

  if (modalIdRef.current === null) {
    modalSeq += 1;
    modalIdRef.current = modalSeq;
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    ensurePopStateListener();

    const id = modalIdRef.current;

    if (!isOpen) {
      removeFromStack(id);
      return undefined;
    }

    if (!openModals.some((m) => m.id === id)) {
      openModals.push({ id, onCloseRef });
    }

    if (!sentinelPushed) {
      window.history.pushState(
        { ...(window.history.state || {}), __comunaModalLayer: true },
        ''
      );
      sentinelPushed = true;
    }

    return () => {
      removeFromStack(id);
    };
  }, [isOpen]);
}
