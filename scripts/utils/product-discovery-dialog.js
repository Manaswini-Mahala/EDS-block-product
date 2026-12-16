export default function createDiscoveryDialog(dialog, { onClose, fallbackFocus } = {}) {
  const doc = dialog.ownerDocument;
  let scrollLock;
  let returnFocus;
  dialog.dataset.discoveryModal = '';

  function visible(control) {
    return control?.isConnected && !control.disabled && !control.closest('[hidden]')
      && control.getClientRects().length;
  }

  function close(restoreFocus = true) {
    if (scrollLock === undefined) return;
    const overflow = scrollLock;
    scrollLock = undefined;
    if (dialog.open) dialog.close();
    doc.documentElement.style.overflow = overflow;
    onClose?.();
    if (!restoreFocus) return;
    const target = visible(returnFocus) ? returnFocus : fallbackFocus?.();
    if (visible(target)) {
      target.focus({ preventScroll: true });
    }
  }

  function open(trigger, initialFocus) {
    if (dialog.open) return false;
    doc.querySelectorAll('dialog[data-discovery-modal]').forEach((other) => {
      if (other !== dialog && other.open) {
        other.dispatchEvent(new CustomEvent('discovery-modal-close'));
      }
    });
    if (doc.querySelector('dialog:modal')) return false;
    returnFocus = trigger;
    scrollLock = doc.documentElement.style.overflow;
    doc.documentElement.style.overflow = 'hidden';
    try {
      dialog.showModal();
    } catch (error) {
      close(false);
      throw error;
    }
    initialFocus?.focus();
    return true;
  }

  function cancel(event) {
    event.preventDefault();
    close();
  }

  function externalClose() { if (!dialog.open) close(); }
  function coordinatedClose() { close(false); }
  function trapFocus(event) {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button, input, select, a[href], [tabindex]')]
      .filter((control) => !control.matches(':disabled') && control.tabIndex >= 0
        && !control.closest('[hidden]') && control.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && doc.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && doc.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  dialog.addEventListener('cancel', cancel);
  dialog.addEventListener('close', externalClose);
  dialog.addEventListener('keydown', trapFocus);
  dialog.addEventListener('discovery-modal-close', coordinatedClose);
  return {
    open,
    close,
    dispose: () => {
      close(false);
      dialog.removeEventListener('cancel', cancel);
      dialog.removeEventListener('close', externalClose);
      dialog.removeEventListener('keydown', trapFocus);
      dialog.removeEventListener('discovery-modal-close', coordinatedClose);
    },
  };
}
