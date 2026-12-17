function getCapacitorBridge() {
  if (typeof window === 'undefined') return null;
  return window.Capacitor || null;
}

export function isNativePlatform() {
  const cap = getCapacitorBridge();
  if (!cap) return false;
  try {
    if (typeof cap.isNativePlatform === 'function') {
      return Boolean(cap.isNativePlatform());
    }
    if (typeof cap.getPlatform === 'function') {
      return cap.getPlatform() !== 'web';
    }
  } catch {
    return false;
  }
  return false;
}

export function getNativePlatform() {
  const cap = getCapacitorBridge();
  if (!cap) return 'web';
  try {
    if (typeof cap.getPlatform === 'function') {
      return String(cap.getPlatform() || 'web');
    }
  } catch {
    return 'web';
  }
  return 'web';
}

export function isNativeAndroid() {
  return isNativePlatform() && getNativePlatform() === 'android';
}

export function isPluginAvailable(pluginName) {
  const cap = getCapacitorBridge();
  if (!cap || !pluginName) return false;
  try {
    if (typeof cap.isPluginAvailable === 'function') {
      return Boolean(cap.isPluginAvailable(pluginName));
    }
    return Boolean(cap.Plugins?.[pluginName]);
  } catch {
    return false;
  }
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return true;
    if (window.matchMedia?.('(display-mode: fullscreen)')?.matches) return true;
    if (window.navigator?.standalone === true) return true;
  } catch {
    return false;
  }
  return false;
}

export function isIosSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIosDevice =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
  if (!isIosDevice) return false;
  const isThirdPartyBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(ua);
  return !isThirdPartyBrowser;
}

export function isAndroidBrowser() {
  if (typeof navigator === 'undefined') return false;
  if (isNativeAndroid()) return false;
  return /Android/i.test(navigator.userAgent || '');
}

export async function openExternalUrl(url) {
  const safeUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(safeUrl)) return false;

  if (isNativeAndroid() && isPluginAvailable('Browser')) {
    try {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url: safeUrl });
      return true;
    } catch {
      // Fallback al navegador estándar si el plugin falla
    }
  }

  if (typeof window !== 'undefined') {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

export async function getNativeAppVersionCode() {
  if (!isNativeAndroid() || !isPluginAvailable('App')) {
    return 1;
  }
  try {
    const { App } = await import('@capacitor/app');
    const info = await App.getInfo();
    const parsed = Number.parseInt(String(info?.build || '1'), 10);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
  } catch {
    return 1;
  }
}
