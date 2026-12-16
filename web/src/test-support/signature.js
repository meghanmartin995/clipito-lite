/* Test helper: draws a signature in the «Tu firma» window, which opens on Dibujar (#196). jsdom has no canvas, so the pad's canvas gets a
   context that draws nothing and a small real PNG as its picture: the app saves and places it as it would a drawn signature. */
/* 360 × 80, one wavy blue line: as wide as a signature drawn on the pad */
export const DRAWN_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAWgAAABQCAYAAAA0u++hAAABwElEQVR42u3cy20CURBFQTJhT2rkvx4SQCDQwO1PleSdLU2f1/PMwvLlAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADQyfV2P159KZRpr46dx4IeZ34v57XXPb/zqhFZ0tTPa/9dO911Z8GiVrnoXRC66w4/Xi5Lm+mje6679rR6kS1s5kV2WeSa6E6rJXJZ5F5e3XXf1N2nCIfVbn7ddTe/YA6t8Ny67/tAZN8Ec3iN5tXds5hVMIdY+NPTlpfHzptRMIepu/m0dznPDTbxUHU3l51nTLBJh6u7eew844JNOGTdzWHnGRvMs3t27T27y9kMug+ZQXvPLJhZ1nTX3iwuZ8FGzOQvITyj7qwN5u9ZzWfnPZvDNKPuDebc8n8t7LxDNKvurebV3bM4vOIz+49wO+fWXXuHZn7ddde90AcinyAtrUtCd+++7oJ1bOKXYqaJ7tmdV1qw8i+y7pk+uue6ay9Y+Va6677tbtDdopZvp7vu2+4K7T8MJdZ/F1f3zB7rnrs/tH8T5dmXQrpvaq+OnQcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAICzPACoZR/fSeee7gAAAABJRU5ErkJggg==';

const context = () => new Proxy({}, { get: () => () => {}, set: () => true });
const onPad = canvas => Boolean(canvas.closest?.('.pad'));

/* Only the canvas of a signature pad changes; every other canvas keeps what jsdom gives it. Call it before the window opens. */
export function stubCanvas() {
  const proto = globalThis.HTMLCanvasElement?.prototype;
  if (!proto || proto.getContext.stubbedForSignature) return;
  const { getContext, toDataURL } = proto, { setPointerCapture } = globalThis.Element.prototype;
  proto.getContext = function (...args) { return onPad(this) ? (this.padContext ||= context()) : getContext.apply(this, args); };
  proto.getContext.stubbedForSignature = true;
  proto.toDataURL = function (...args) { return onPad(this) ? DRAWN_PNG : toDataURL.apply(this, args); };
  proto.setPointerCapture = function (...args) { if (!onPad(this)) setPointerCapture?.apply(this, args); }; // jsdom has no active pointer for a synthetic event
}

/* With the «Tu firma» window open on Dibujar: one stroke on the pad, then (unless press is false) its main button. */
export function drawSignature({ press = true } = {}) {
  const canvas = document.querySelector('#layer #mp canvas');
  if (!canvas) throw new Error('the «Tu firma» window is not open on Dibujar');
  const at = (type, x) => canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 20 }));
  at('pointerdown', 10);
  at('pointermove', 60);
  at('pointerup', 60);
  if (press) document.querySelector('#layer #ps').click();
}
