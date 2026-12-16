/* Copies the link to sign to the clipboard. Infrastructure: it only talks to the browser.
   Call it inside the click, before any await. The browser lets a page write to the clipboard only right after a click,
   and the link can take seconds to exist (the request to the API, which may be waking up). So the link may be a promise:
   navigator.clipboard.write with a ClipboardItem whose data is that promise takes the click now and the text later
   (Chrome and Safari). If that is missing or fails: writeText, then execCommand('copy') on a selected field.
   link: string | Promise<string | null>; null means there is nothing to copy (the send failed).
   options.field() -> the input that shows the link, to select it for execCommand; a hidden field is made otherwise.
   Resolves true when one of them took it. */
export async function copyLink(link, { field = () => null, env = globalThis } = {}) {
  const pending = Promise.resolve(link).catch(() => null);
  const clipboard = env.navigator?.clipboard;
  if (typeof clipboard?.write === 'function' && typeof env.ClipboardItem === 'function') {
    try {
      const blob = pending.then(text => {
        if (!text) throw new Error('no link');
        return new env.Blob([text], { type: 'text/plain' });
      });
      blob.catch(() => {}); // the write sees the failure; this only keeps it from being reported as unhandled
      await clipboard.write([new env.ClipboardItem({ 'text/plain': blob })]);
      return true;
    } catch {
      // no promise support, no permission or no link: try the others
    }
  }
  const text = await pending;
  if (!text) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return execCopy(text, env.document, field());
  }
}

/* The old way: select the text in a field and ask the document to copy it. */
function execCopy(text, doc, field) {
  if (!doc?.execCommand) return false;
  const own = field?.isConnected && !field.closest('[hidden]') ? null : doc.createElement('textarea');
  const input = own ?? field;
  if (own) {
    own.value = text;
    own.setAttribute('readonly', '');
    own.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    doc.body.appendChild(own);
  }
  try {
    input.focus?.();
    input.select();
    return doc.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    own?.remove();
  }
}
